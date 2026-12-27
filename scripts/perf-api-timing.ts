import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
} from '../packages/db/src/client'
import {
    SCALE_AHEAD_MS,
    SCALE_EMAIL,
    SCALE_NOW,
    SCALE_PASSWORD,
    SCALE_PROJECT_ID,
} from './perf-scale-seed'

/**
 * Times the HTTP endpoints the Studio and the phone app call on their main
 * screens, against a database seeded by scripts/perf-scale-seed.ts. The
 * script boots the API itself (apps/api/src/index.ts) on a free loopback
 * port against the seeded database, signs in over HTTP as the seeded user,
 * then times every case twice: one cold call (the first request for that
 * endpoint after boot, with cold prepared statements and page cache) and
 * `--runs` warm calls (default 20). Every measured run is recorded in the
 * JSON output; the console prints median and p95.
 *
 * The queue tab counts ride along inside every queue page response (the
 * summary object), so the queue cases below time list-and-counts together,
 * which is what the screens pay.
 *
 * usage: perf-api-timing.ts (--sqlite <path> | --postgres-url <url>)
 *        [--runs N] [--out <path>] [--label <name>] [--keep]
 * --keep leaves the API running (prints its origin) for the Studio
 * interaction measurement instead of stopping it.
 */

interface CaseResult {
    readonly name: string
    readonly coldMs: number
    readonly runsMs: readonly number[]
    readonly medianMs: number
    readonly p95Ms: number
    readonly maxMs: number
    readonly bytes: number
}

interface Case {
    readonly name: string
    readonly run: () => Promise<{ readonly bytes: number; readonly ms: number }>
}

const rootDirectory = resolve(import.meta.dirname, '..')

async function freePort(): Promise<number> {
    return new Promise((resolvePort, reject) => {
        const server = createServer()
        server.once('error', reject)
        server.listen({ host: '127.0.0.1', port: 0 }, () => {
            const address = server.address()
            if (address === null || typeof address === 'string') {
                reject(new Error('No ephemeral port'))
                return
            }
            const { port } = address
            server.close(error => (error ? reject(error) : resolvePort(port)))
        })
    })
}

async function waitForUrl(url: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    let last: unknown
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url)
            if (response.ok) return
            last = new Error(`${url} answered ${response.status}`)
        } catch (error) {
            last = error
        }
        await Bun.sleep(250)
    }
    throw new Error(`${url} did not become ready: ${String(last)}`)
}

function stats(name: string, coldMs: number, runsMs: number[], bytes: number): CaseResult {
    const sorted = [...runsMs].sort((a, b) => a - b)
    const at = (fraction: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!
    return {
        name,
        coldMs: Math.round(coldMs * 100) / 100,
        runsMs: runsMs.map(value => Math.round(value * 100) / 100),
        medianMs:
            Math.round(((sorted[Math.floor((sorted.length - 1) / 2)]! + at(0.5)) / 2) * 100) / 100,
        p95Ms: Math.round(at(0.95) * 100) / 100,
        maxMs: Math.round(sorted.at(-1)! * 100) / 100,
        bytes,
    }
}

function flagValue(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name)
    return index === -1 ? undefined : args[index + 1]
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)
    const sqlitePath = flagValue(args, '--sqlite')
    const postgresUrl = flagValue(args, '--postgres-url')
    const runs = Number(flagValue(args, '--runs') ?? 20)
    const concurrency = Number(flagValue(args, '--concurrency') ?? 1)
    if (!Number.isSafeInteger(concurrency) || concurrency < 1 || runs % concurrency !== 0)
        throw new Error('runs must be divisible by concurrency')
    const only = flagValue(args, '--only')?.split(',')
    const label = flagValue(args, '--label') ?? 'run'
    const keep = args.includes('--keep')
    if ((sqlitePath === undefined) === (postgresUrl === undefined)) {
        throw new Error(
            'usage: perf-api-timing.ts (--sqlite <path> | --postgres-url <url>) [--runs N] [--out <path>] [--keep]'
        )
    }

    // Probe the seeded database before the API opens it: the editor
    // publication and the calendar windows come from the data itself.
    const probe =
        sqlitePath !== undefined
            ? { kind: 'sqlite' as const, database: createDatabase(sqlitePath) }
            : { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl!) }
    let editorPublicationId: string
    let channelId: string
    try {
        const probeCount = await probe.database.sql
            .statement<{ readonly count: number }, [string]>(
                'select count(*) as count from posts where project_id = ?1'
            )
            .get(SCALE_PROJECT_ID)
        if ((probeCount?.count ?? 0) === 0) {
            throw new Error('database is not seeded; run perf-scale-seed.ts first')
        }
        const editor = await probe.database.sql
            .statement<{ readonly id: string }, [string]>(
                `select id from publications
                 where project_id = ?1 and state = 'published' and target_revision_id is not null
                 order by created_at, id limit 1`
            )
            .get(SCALE_PROJECT_ID)
        const channel = await probe.database.sql
            .statement<{ readonly id: string }, [string]>(
                `select channel_id as id from project_channel_attachments
                 where project_id = ?1 order by channel_id limit 1`
            )
            .get(SCALE_PROJECT_ID)
        if (editor === null || channel === null) {
            throw new Error('seeded shape incomplete; run perf-scale-seed.ts first')
        }
        editorPublicationId = editor.id
        channelId = channel.id
    } finally {
        if (probe.kind === 'sqlite') closeDatabase(probe.database)
        else await closePostgresDatabase(probe.database)
    }

    const port = await freePort()
    const origin = `http://127.0.0.1:${port}`
    const mediaDirectory = mkdtempSync(join(tmpdir(), 'perf-api-media-'))
    const apiEnvironment: Record<string, string> = {
        ...(process.env as Record<string, string>),
        NODE_ENV: 'test',
        PORT: String(port),
        POSTDOT_MIGRATIONS_DIR: join(rootDirectory, 'packages/db/migrations'),
        POSTDOT_MEDIA_STORE: 'local',
        POSTDOT_MEDIA_DIRECTORY: mediaDirectory,
        POSTDOT_MEDIA_STORE_ID: 'perf-local',
        POSTDOT_WEB_ENABLED: 'false',
        POSTDOT_TRUSTED_PROXIES: '',
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: 'postdot-perf-auth-secret-which-is-long-enough',
        POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-perf-media-secret-which-is-long-enough',
        POSTDOT_PUBLISHER_ENCRYPTION_KEY:
            '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'perf-v1',
        POSTDOT_WEB_ORIGIN: origin,
        LOG_LEVEL: 'silent',
        LOG_PRETTY: 'false',
    }
    if (sqlitePath !== undefined) {
        apiEnvironment.DB_FILE_NAME = sqlitePath
        delete apiEnvironment.POSTDOT_DATABASE_URL
    } else {
        apiEnvironment.POSTDOT_DATABASE_URL = postgresUrl!
    }

    const api = Bun.spawn(
        ['bun', args.includes('--built') ? './apps/api/dist/index.js' : './apps/api/src/index.ts'],
        {
            cwd: rootDirectory,
            env: apiEnvironment,
            stdout: 'ignore',
            stderr: 'inherit',
        }
    )
    const stop = async () => {
        api.kill('SIGTERM')
        await api.exited
    }

    try {
        await waitForUrl(`${origin}/api/auth/get-session`, 120_000)

        const signIn = await fetch(`${origin}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: SCALE_EMAIL, password: SCALE_PASSWORD }),
        })
        if (!signIn.ok) {
            throw new Error(`sign-in answered ${signIn.status}: ${await signIn.text()}`)
        }
        const cookies = signIn.headers.getSetCookie()
        const sessionCookie = cookies
            .map(cookie => cookie.split(';')[0]!)
            .find(cookie => cookie.includes('session_token'))
        if (sessionCookie === undefined) {
            throw new Error(`sign-in set no session cookie: ${cookies.join(', ')}`)
        }

        const call = async (path: string): Promise<{ bytes: number; ms: number }> => {
            const started = performance.now()
            const response = await fetch(`${origin}${path}`, {
                headers: { cookie: sessionCookie },
            })
            const body = await response.arrayBuffer()
            const ms = performance.now() - started
            if (!response.ok) {
                throw new Error(
                    `GET ${path} answered ${response.status}: ${new TextDecoder().decode(body).slice(0, 300)}`
                )
            }
            return { bytes: body.byteLength, ms }
        }

        const project = SCALE_PROJECT_ID
        const monthFrom = Date.UTC(2026, 10, 1)
        const monthTo = monthFrom + 30 * 86_400_000
        const futureMonthFrom = Date.UTC(2027, 0, 1)
        const futureMonthTo = futureMonthFrom + 31 * 86_400_000
        const weekFrom = SCALE_NOW - 7 * 86_400_000
        const weekTo = SCALE_NOW
        const aheadTo = SCALE_NOW + SCALE_AHEAD_MS

        const traverse = async (
            base: string,
            options: { readonly skipSummaryOnCursorPages?: boolean } = {}
        ): Promise<{ bytes: number; ms: number }> => {
            const started = performance.now()
            let cursor: string | null = null
            let bytes = 0
            let pages = 0
            do {
                const skipSummary =
                    options.skipSummaryOnCursorPages === true && cursor !== null
                        ? '&includeSummary=false'
                        : ''
                const path = `${base}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}${skipSummary}`
                const response = await fetch(`${origin}${path}`, {
                    headers: { cookie: sessionCookie },
                })
                if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`)
                const text = await response.text()
                bytes += text.length
                pages += 1
                const page = JSON.parse(text) as { nextCursor: string | null }
                cursor = page.nextCursor
                if (pages > 400) throw new Error('traversal did not terminate')
            } while (cursor !== null)
            return { bytes, ms: performance.now() - started }
        }

        // A Load more gesture: the first page is read once without timing, then
        // the cursor page is timed with and without the summary skip, which is
        // the before/after of the includeSummary fix on the same code.
        const loadMorePage =
            (skipSummary: boolean) => async (): Promise<{ bytes: number; ms: number }> => {
                const firstResponse = await fetch(
                    `${origin}/api/projects/${project}/publications?limit=50&sort=queue`,
                    { headers: { cookie: sessionCookie } }
                )
                if (!firstResponse.ok) throw new Error('first page failed')
                const firstPage = (await firstResponse.json()) as { nextCursor: string | null }
                if (firstPage.nextCursor === null) throw new Error('no second page')
                const skip = skipSummary ? '&includeSummary=false' : ''
                return call(
                    `/api/projects/${project}/publications?limit=50&sort=queue&cursor=${encodeURIComponent(firstPage.nextCursor)}${skip}`
                )
            }

        const timed = (path: string) => async (): Promise<{ bytes: number; ms: number }> =>
            call(path)

        const cases: Case[] = [
            { name: 'projects', run: timed('/api/projects') },
            { name: 'channels', run: timed(`/api/projects/${project}/channels`) },
            { name: 'media', run: timed(`/api/projects/${project}/media?limit=50`) },
            {
                name: 'media.search',
                run: timed(`/api/projects/${project}/media?limit=50&search=image`),
            },
            { name: 'activity', run: timed(`/api/projects/${project}/audit-events?limit=50`) },
            { name: 'report', run: timed(`/api/projects/${project}/analytics/export.csv?days=30`) },
            {
                name: 'queue.all.first-page',
                run: timed(`/api/projects/${project}/publications?limit=50&sort=queue`),
            },
            {
                name: 'queue.tab.scheduled',
                run: timed(
                    `/api/projects/${project}/publications?limit=50&sort=queue&state=scheduled`
                ),
            },
            {
                name: 'queue.tab.planned',
                run: timed(
                    `/api/projects/${project}/publications?limit=50&sort=queue&state=planned`
                ),
            },
            {
                name: 'queue.tab.draft',
                run: timed(
                    `/api/projects/${project}/publications?limit=50&sort=updated_desc&state=draft`
                ),
            },
            {
                name: 'queue.tab.published',
                run: timed(
                    `/api/projects/${project}/publications?limit=50&sort=scheduled_desc&state=published`
                ),
            },
            {
                name: 'queue.sort.created_asc',
                run: timed(`/api/projects/${project}/publications?limit=50&sort=created_asc`),
            },
            {
                name: 'queue.channel',
                run: timed(
                    `/api/projects/${project}/publications?limit=50&sort=queue&channelId=${channelId}`
                ),
            },
            {
                name: 'queue.load-more.with-summary',
                run: loadMorePage(false),
            },
            {
                name: 'queue.load-more.skip-summary',
                run: loadMorePage(true),
            },
            {
                name: 'calendar.month.first-page',
                run: timed(
                    `/api/projects/${project}/publications?limit=100&sort=queue&from=${monthFrom}&to=${monthTo}`
                ),
            },
            {
                name: 'calendar.month.all-pages',
                run: () =>
                    traverse(
                        `/api/projects/${project}/publications?limit=100&sort=queue&from=${monthFrom}&to=${monthTo}`
                    ),
            },
            {
                name: 'calendar.month.all-pages-skip-summary',
                run: () =>
                    traverse(
                        `/api/projects/${project}/publications?limit=100&sort=queue&from=${monthFrom}&to=${monthTo}`,
                        { skipSummaryOnCursorPages: true }
                    ),
            },
            {
                name: 'calendar.future-month.all-pages',
                run: () =>
                    traverse(
                        `/api/projects/${project}/publications?limit=100&sort=queue&from=${futureMonthFrom}&to=${futureMonthTo}`
                    ),
            },
            {
                name: 'calendar.future-month.all-pages-skip-summary',
                run: () =>
                    traverse(
                        `/api/projects/${project}/publications?limit=100&sort=queue&from=${futureMonthFrom}&to=${futureMonthTo}`,
                        { skipSummaryOnCursorPages: true }
                    ),
            },
            {
                name: 'calendar.week.all-pages',
                run: () =>
                    traverse(
                        `/api/projects/${project}/publications?limit=100&sort=queue&from=${weekFrom}&to=${weekTo}`
                    ),
            },
            {
                name: 'calendar.ahead.all-pages',
                run: () =>
                    traverse(
                        `/api/projects/${project}/publications?limit=100&sort=queue&from=${SCALE_NOW}&to=${aheadTo}`
                    ),
            },
            {
                name: 'publications.due',
                run: timed(`/api/projects/${project}/publications/due`),
            },
            { name: 'overview', run: timed('/api/project-overviews') },
            {
                name: 'inbox.all',
                run: timed(`/api/projects/${project}/inbox?limit=50`),
            },
            {
                name: 'inbox.unreplied',
                run: timed(`/api/projects/${project}/inbox?limit=50&status=unreplied`),
            },
            {
                name: 'inbox.search',
                run: timed(`/api/projects/${project}/inbox?limit=50&q=reader-042`),
            },
            {
                // The notification inbox reads suppress publish-undone notifications
                // through a correlated EXISTS on audit_events; without migration 0074's
                // covering index the project read is a ~56 s single query at this scale
                // (it also runs as the event stream's access check on every connect).
                name: 'notifications.project',
                run: timed(`/api/projects/${project}/notifications?limit=25`),
            },
            {
                name: 'notifications.user',
                run: timed(`/api/notifications?limit=25&projectId=${project}`),
            },
            {
                name: 'performance.30d',
                run: timed(`/api/projects/${project}/analytics?days=30`),
            },
            {
                name: 'performance.365d',
                run: timed(
                    `/api/projects/${project}/analytics?from=${SCALE_NOW - 365 * 86_400_000}&to=${SCALE_NOW}`
                ),
            },
            {
                name: 'performance.provider-analytics',
                run: timed(`/api/projects/${project}/analytics/provider/mastodon`),
            },
            {
                name: 'publication.editor-state',
                run: timed(`/api/projects/${project}/publications/${editorPublicationId}/editor`),
            },
            { name: 'search.body', run: timed('/api/search?q=harbor') },
            { name: 'search.title', run: timed('/api/search?q=Post%200042') },
        ]

        const results: CaseResult[] = []
        const exclude = (flagValue(args, '--exclude') ?? '')
            .split(',')
            .map(value => value.trim())
            .filter(value => value.length > 0)
        for (const testCase of cases) {
            if (only && !only.includes(testCase.name)) continue
            if (exclude.some(prefix => testCase.name.startsWith(prefix))) continue
            // The first call of a case is its cold sample: cold prepared
            // statements and page cache for that statement shape.
            const cold = await testCase.run()
            const runsMs: number[] = []
            let bytes = cold.bytes
            for (let i = 0; i < runs; i += concurrency) {
                for (const outcome of await Promise.all(
                    Array.from({ length: concurrency }, () => testCase.run())
                )) {
                    runsMs.push(outcome.ms)
                    bytes = outcome.bytes
                }
            }
            const summary = stats(testCase.name, cold.ms, runsMs, bytes)
            results.push(summary)
            console.log(
                `${summary.name}: cold ${summary.coldMs} ms, median ${summary.medianMs} ms, p95 ${summary.p95Ms} ms, max ${summary.maxMs} ms, bytes ${summary.bytes}`
            )
        }

        const report = {
            label,
            engine: sqlitePath !== undefined ? 'sqlite' : 'postgres',
            origin,
            runs,
            concurrency,
            projectId: project,
            cases: results,
        }
        const outPath = flagValue(args, '--out')
        if (outPath !== undefined) await Bun.write(outPath, `${JSON.stringify(report, null, 2)}\n`)
        console.log(JSON.stringify({ label, engine: report.engine, cases: results.length }))
        if (keep) {
            console.log(`API kept running at ${origin} (email ${SCALE_EMAIL})`)
            await api.exited
        }
    } finally {
        if (!keep) await stop()
    }
}

await main()
