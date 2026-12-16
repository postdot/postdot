import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAnalyticsStore } from '../packages/db/src/analytics-store'
import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    type DatabaseHandle,
} from '../packages/db/src/client'
import { createManualStore } from '../packages/db/src/manual-store'
import { createMediaAssetStore } from '../packages/db/src/media-asset-store'
import { createProjectInboxStore } from '../packages/db/src/project-inbox-store'
import { createProjectOverviewStore } from '../packages/db/src/project-overview-store'
import { createTaxonomyStore } from '../packages/db/src/taxonomy-store'
import { createLocalMediaStore } from '../packages/media/src/local-store'
import {
    PERF_NOW,
    PERF_PROJECT_ID,
    PERF_SUBJECT_ID,
    PERF_YEAR_MS,
    type PerfSeedResult,
} from './perf-seed'

/**
 * Times the store calls behind the API reads Studio makes, on a database
 * seeded by perf-seed.ts. Two warmup runs per case are discarded; every
 * measured run is recorded in the JSON output (no medians-only reporting).
 * Response byte sizes are the JSON encoding of the store result, which is
 * what the API serializes for these routes.
 */

interface CaseResult {
    readonly name: string
    readonly runsMs: readonly number[]
    readonly medianMs: number
    readonly p95Ms: number
    readonly minMs: number
    readonly maxMs: number
    readonly resultBytes: number
    readonly rows: number
}

interface Case {
    readonly name: string
    readonly run: () => Promise<{ readonly rows: number; readonly bytes: number }>
}

function stats(name: string, runsMs: number[], resultBytes: number, rows: number): CaseResult {
    const sorted = [...runsMs].sort((a, b) => a - b)
    const at = (fraction: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!
    return {
        name,
        runsMs: runsMs.map(value => Math.round(value * 100) / 100),
        medianMs: Math.round(at(0.5) * 100) / 100,
        p95Ms: Math.round(at(0.95) * 100) / 100,
        minMs: Math.round(sorted[0]! * 100) / 100,
        maxMs: Math.round(sorted.at(-1)! * 100) / 100,
        resultBytes,
        rows,
    }
}

function bytesOf(value: unknown): number {
    return JSON.stringify(value).length
}

export function buildCases(database: DatabaseHandle, seed: PerfSeedResult): Case[] {
    const { projectId, subjectId } = seed
    const manual = createManualStore(database, { now: () => PERF_NOW })
    const inbox = createProjectInboxStore(database)
    const analytics = createAnalyticsStore(database, { now: () => PERF_NOW })
    const taxonomy = createTaxonomyStore(database)
    const overview = createProjectOverviewStore(database)
    const media = createMediaAssetStore(
        database,
        createLocalMediaStore({
            rootDirectory: mkdtempSync(join(tmpdir(), 'perf-media-')),
            storeId: 'perf-local',
            maxObjectBytes: 1024 * 1024 * 1024,
        }),
        { now: () => PERF_NOW }
    )
    const page = (options: Parameters<typeof manual.listPublicationSummaryPage>[2]) => async () => {
        const result = await manual.listPublicationSummaryPage(projectId, subjectId, options)
        if (result === null) throw new Error('publication page returned null')
        return { rows: result.publications.length, bytes: bytesOf(result) }
    }
    const allPages =
        (options: Parameters<typeof manual.listPublicationSummaryPage>[2]) => async () => {
            let cursor: string | null = null
            let rows = 0
            let pages = 0
            do {
                const result = await manual.listPublicationSummaryPage(projectId, subjectId, {
                    ...options,
                    cursor,
                    limit: 100,
                })
                if (result === null) throw new Error('publication page returned null')
                rows += result.publications.length
                pages += 1
                cursor = result.nextCursor
            } while (cursor !== null)
            return { rows, bytes: pages }
        }
    return [
        { name: 'queue.all.first-page', run: page({ limit: 100, sort: 'queue' }) },
        {
            name: 'queue.all.second-page',
            run: async () => {
                const first = await manual.listPublicationSummaryPage(projectId, subjectId, {
                    limit: 100,
                    sort: 'queue',
                })
                if (first === null || first.nextCursor === null) throw new Error('no second page')
                const second = await manual.listPublicationSummaryPage(projectId, subjectId, {
                    cursor: first.nextCursor,
                    limit: 100,
                    sort: 'queue',
                })
                if (second === null) throw new Error('publication page returned null')
                return { rows: second.publications.length, bytes: bytesOf(second) }
            },
        },
        {
            name: 'queue.tab.scheduled',
            run: page({ limit: 100, sort: 'queue', state: 'scheduled' }),
        },
        {
            name: 'queue.tab.draft',
            run: page({ limit: 100, sort: 'updated_desc', state: 'draft' }),
        },
        {
            name: 'queue.tab.published',
            run: page({ limit: 100, sort: 'scheduled_desc', state: 'published' }),
        },
        {
            name: 'queue.tab.cancelled',
            run: page({ limit: 100, sort: 'updated_desc', state: 'cancelled' }),
        },
        { name: 'queue.sort.updated_desc', run: page({ limit: 100, sort: 'updated_desc' }) },
        { name: 'queue.sort.updated_asc', run: page({ limit: 100, sort: 'updated_asc' }) },
        { name: 'queue.sort.created_desc', run: page({ limit: 100, sort: 'created_desc' }) },
        { name: 'queue.sort.created_asc', run: page({ limit: 100, sort: 'created_asc' }) },
        { name: 'queue.sort.scheduled_desc', run: page({ limit: 100, sort: 'scheduled_desc' }) },
        { name: 'queue.sort.scheduled_asc', run: page({ limit: 100, sort: 'scheduled_asc' }) },
        {
            name: 'queue.channel',
            run: page({ limit: 100, sort: 'queue', channelId: seed.channelIds[0] }),
        },
        {
            name: 'queue.tags',
            run: page({
                limit: 100,
                sort: 'queue',
                filter: { tagIds: [seed.tagIds[0]!, seed.tagIds[1]!] },
            }),
        },
        {
            name: 'queue.tags.single',
            run: page({ limit: 100, sort: 'queue', filter: { tagIds: [seed.tagIds[0]!] } }),
        },
        {
            name: 'calendar.month.first-page',
            run: page({
                limit: 100,
                sort: 'queue',
                from: seed.monthRange.from,
                to: seed.monthRange.to,
            }),
        },
        {
            name: 'calendar.month.all-pages',
            run: allPages({ sort: 'queue', from: seed.monthRange.from, to: seed.monthRange.to }),
        },
        {
            name: 'calendar.week.all-pages',
            run: allPages({ sort: 'queue', from: seed.weekRange.from, to: seed.weekRange.to }),
        },
        {
            name: 'publication.editor-state',
            run: async () => {
                const result = await manual.getPublicationEditorState(
                    projectId,
                    seed.editorPublicationId,
                    subjectId
                )
                if (result === null) throw new Error('editor state returned null')
                return { rows: 1, bytes: bytesOf(result) }
            },
        },
        {
            name: 'inbox.all',
            run: async () => {
                const result = await inbox.list({ projectId, subjectId, limit: 50 })
                if (result === null) throw new Error('inbox returned null')
                return { rows: result.comments.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'inbox.unreplied',
            run: async () => {
                const result = await inbox.list({
                    projectId,
                    subjectId,
                    limit: 50,
                    status: 'unreplied',
                })
                if (result === null) throw new Error('inbox returned null')
                return { rows: result.comments.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'inbox.search',
            run: async () => {
                const result = await inbox.list({
                    projectId,
                    subjectId,
                    limit: 50,
                    query: 'reader-042',
                })
                if (result === null) throw new Error('inbox returned null')
                return { rows: result.comments.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'performance.30d',
            run: async () => {
                const result = await analytics.getProjectAnalytics({
                    projectId,
                    subjectId,
                    days: 30,
                })
                if (result === null) throw new Error('analytics returned null')
                return { rows: result.historical.buckets.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'performance.365d',
            run: async () => {
                const result = await analytics.getProjectAnalytics({
                    projectId,
                    subjectId,
                    from: PERF_NOW - PERF_YEAR_MS,
                    to: PERF_NOW,
                })
                if (result === null) throw new Error('analytics returned null')
                return { rows: result.historical.buckets.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'media.library.newest',
            run: async () => {
                const result = await media.listAssetsPage({ projectId, subjectId, limit: 24 })
                if (result === null) throw new Error('media page returned null')
                return { rows: result.items.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'media.library.name_asc',
            run: async () => {
                const result = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    limit: 24,
                    sort: 'name_asc',
                })
                if (result === null) throw new Error('media page returned null')
                return { rows: result.items.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'media.library.largest',
            run: async () => {
                const result = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    limit: 24,
                    sort: 'largest',
                })
                if (result === null) throw new Error('media page returned null')
                return { rows: result.items.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'media.library.search',
            run: async () => {
                const result = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    limit: 24,
                    search: 'image-010',
                })
                if (result === null) throw new Error('media page returned null')
                return { rows: result.items.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'tags.list',
            run: async () => {
                const result = await taxonomy.listProjectTags({ projectId, subjectId })
                if (result === null) throw new Error('tags returned null')
                return { rows: result.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'search.body',
            run: async () => {
                const result = await manual.search([projectId], 'harbor')
                return { rows: result.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'search.title',
            run: async () => {
                const result = await manual.search([projectId], 'Post 0042')
                return { rows: result.length, bytes: bytesOf(result) }
            },
        },
        {
            name: 'overview.summaries',
            run: async () => {
                const result = await overview.getSummaries([projectId], PERF_NOW)
                return { rows: result.length, bytes: bytesOf(result) }
            },
        },
    ]
}

export async function measureCases(cases: readonly Case[], runs: number): Promise<CaseResult[]> {
    const results: CaseResult[] = []
    for (const testCase of cases) {
        await testCase.run()
        await testCase.run()
        const runsMs: number[] = []
        let rows = 0
        let resultBytes = 0
        for (let i = 0; i < runs; i += 1) {
            const started = performance.now()
            const outcome = await testCase.run()
            runsMs.push(performance.now() - started)
            rows = outcome.rows
            resultBytes = outcome.bytes
        }
        results.push(stats(testCase.name, runsMs, resultBytes, rows))
        const summary = results.at(-1)!
        console.log(
            `${summary.name}: median ${summary.medianMs} ms, p95 ${summary.p95Ms} ms, rows ${summary.rows}, bytes ${summary.resultBytes}`
        )
    }
    return results
}

function flagValue(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name)
    return index === -1 ? undefined : args[index + 1]
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const sqlitePath = flagValue(args, '--sqlite')
    const postgresUrl = flagValue(args, '--postgres-url')
    const runs = Number(flagValue(args, '--runs') ?? 20)
    const label = flagValue(args, '--label') ?? 'run'
    if ((sqlitePath === undefined) === (postgresUrl === undefined)) {
        throw new Error(
            'usage: perf-measure.ts (--sqlite <path> | --postgres-url <url>) [--runs N] [--out <path>]'
        )
    }
    const opened =
        sqlitePath !== undefined
            ? { kind: 'sqlite' as const, database: createDatabase(sqlitePath) }
            : { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl!) }
    const database: DatabaseHandle = opened.database
    try {
        const probe = await database.sql
            .statement<{ readonly count: number }, [string]>(
                'select count(*) as count from posts where project_id = ?1'
            )
            .get(PERF_PROJECT_ID)
        if ((probe?.count ?? 0) === 0)
            throw new Error('database is not seeded; run perf-seed.ts first')
        const editor = await database.sql
            .statement<{ readonly id: string }, [string]>(
                `select id from publications
                 where project_id = ?1 and state = 'published' and target_revision_id is not null
                 order by created_at, id limit 1`
            )
            .get(PERF_PROJECT_ID)
        const channels = await database.sql
            .statement<{ readonly id: string }, [string]>(
                'select channel_id as id from project_channel_attachments where project_id = ?1 order by channel_id'
            )
            .all(PERF_PROJECT_ID)
        const tags = await database.sql
            .statement<{ readonly id: string }, [string]>(
                'select id from project_tags where project_id = ?1 order by normalized_name, id limit 2'
            )
            .all(PERF_PROJECT_ID)
        if (editor === null || channels.length === 0 || tags.length < 2) {
            throw new Error('seeded shape incomplete; run perf-seed.ts first')
        }
        const monthStart = Date.UTC(2026, 10, 1)
        const seed: PerfSeedResult = {
            projectId: PERF_PROJECT_ID,
            subjectId: PERF_SUBJECT_ID,
            channelIds: channels.map(row => row.id),
            tagIds: tags.map(row => row.id),
            editorPublicationId: editor.id,
            monthRange: { from: monthStart, to: monthStart + 30 * 86_400_000 },
            weekRange: { from: PERF_NOW - 7 * 86_400_000, to: PERF_NOW },
            counts: { posts: 0, publications: 0, tags: 0, media: 0, comments: 0, auditEvents: 0 },
        }
        const exclude = (flagValue(args, '--exclude') ?? '')
            .split(',')
            .map(value => value.trim())
            .filter(value => value.length > 0)
        const cases = buildCases(database, seed).filter(
            testCase => !exclude.some(prefix => testCase.name.startsWith(prefix))
        )
        const results = await measureCases(cases, runs)
        const report = { label, engine: database.sql.dialect, runs, cases: results }
        const outPath = flagValue(args, '--out')
        if (outPath !== undefined) await Bun.write(outPath, `${JSON.stringify(report, null, 2)}\n`)
        console.log(JSON.stringify({ label, engine: report.engine, cases: results.length }))
    } finally {
        if (opened.kind === 'sqlite') closeDatabase(opened.database)
        else await closePostgresDatabase(opened.database)
    }
}
