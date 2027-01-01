import { describe, expect, test } from 'bun:test'

import { sourceRemovalGraceMs, type ProjectSourceLimits } from '@postdot/core'
import type { CustomHttpRequest, CustomHttpResponse } from '@postdot/custom-http'
import { createProjectSourceStore } from '@postdot/db'
import { openTestDatabase, seedTestProject } from '@postdot/db/testing'

import { createSourceHttpClient } from './source-http'
import { createSourceRuntime } from './source-runtime'
import { runIsolatedSourceShell } from './source-shell'

function fakeHttp(
    handler: (
        url: URL,
        headers: Readonly<Record<string, string>>
    ) => { status: number; headers?: Record<string, string | undefined>; body?: string }
) {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    return createSourceHttpClient({
        ownOrigins: ['https://postdot.local'],
        network: {
            resolveHostname: async () => [{ address: '93.184.216.34', family: 4 as const }],
            requester: {
                async request(input: CustomHttpRequest): Promise<CustomHttpResponse> {
                    const res = handler(input.url, input.headers)
                    const bytes = encoder.encode(res.body ?? '')
                    const responseHeaders: Record<string, string> = {}
                    for (const [k, v] of Object.entries(
                        res.headers ?? { 'content-type': 'text/html' }
                    )) {
                        if (v !== undefined) responseHeaders[k] = v
                    }
                    return {
                        status: res.status,
                        headers: responseHeaders,
                        body: decoder.decode(bytes),
                        bodyBytes: bytes,
                        bodyTruncated: false,
                    }
                },
            },
        },
    })
}

describe('createSourceRuntime', () => {
    test('refreshes due sources, uses conditional GET, backs off on failure, and resumes after restart', async () => {
        const opened = await openTestDatabase()
        try {
            const { project, actor } = await seedTestProject(opened.database, {
                name: 'Park',
                subjectId: 'u-rt',
                displayName: 'Alice',
            })
            const store = createProjectSourceStore(opened.database)
            let now = 10_000
            let fail = false

            const http = fakeHttp((_url, headers) => {
                if (fail) return { status: 503 }
                if (headers['if-none-match'] === '"v1"') {
                    return { status: 304, headers: { etag: '"v1"' } }
                }
                return {
                    status: 200,
                    headers: { 'content-type': 'text/html', etag: '"v1"' },
                    body: '<html><head><title>Rules</title></head><body><main><p>Child bicycles allowed.</p></main></body></html>',
                }
            })

            const runtime = createSourceRuntime({
                store,
                http,
                now: () => now,
                limits: { defaultRefreshIntervalMs: 60_000, baseBackoffMs: 30_000 },
            })

            await store.create({
                id: 'src-page',
                projectId: project.id,
                kind: 'page',
                name: 'Rules',
                address: 'https://park.example/rules',
                createdByActorId: actor.id,
                now,
            })

            // First poll reads the page.
            const first = await runtime.pollOnce()
            expect(first.updated).toBe(1)
            const afterFirst = await store.get(project.id, 'src-page')
            expect(afterFirst?.state).toBe('ready')
            expect(afterFirst?.documentCount).toBe(1)
            expect(afterFirst?.etag).toBe('"v1"')

            // Advance past refresh interval: 304 keeps copy unchanged.
            now += 61_000
            const second = await runtime.pollOnce()
            expect(second.unchanged).toBe(1)

            // Failure marks source failed with plain reason and backoff.
            now += 61_000
            fail = true
            const third = await runtime.pollOnce()
            expect(third.failed).toBe(1)
            const afterFail = await store.get(project.id, 'src-page')
            expect(afterFail?.state).toBe('failed')
            expect(afterFail?.failureReason).toContain('503')
            expect(afterFail?.consecutiveFailures).toBe(1)

            // Simulate a restart in the middle of reading: source stuck in `reading` with future lease.
            fail = false
            await store.requestRefresh(project.id, 'src-page', now)
            await store.claimDue(now, 1, 300_000)
            // Restart recovers it immediately and pollOnce completes it.
            await store.recoverReadingOnStartup(now + 1_000)
            now += 1_000
            const resumed = await runtime.pollOnce()
            expect(resumed.unchanged).toBe(1)
            expect((await store.get(project.id, 'src-page'))?.state).toBe('ready')
        } finally {
            await opened.close()
        }
    })
})

describe('a site as it is read', () => {
    const page = (title: string, body: string, head = '') =>
        `<html><head><title>${title}</title>${head}</head><body><main><p>${body}</p></main></body></html>`
    type Answer = { status: number; headers?: Record<string, string>; body?: string }
    async function read(
        answer: (url: URL) => Answer,
        limits: Partial<ProjectSourceLimits> = {},
        address = 'https://park.example/'
    ) {
        const opened = await openTestDatabase()
        const { project, actor } = await seedTestProject(opened.database, {
            name: 'Park',
            subjectId: 'u-site',
            displayName: 'Alice',
        })
        const store = createProjectSourceStore(opened.database)
        const world = { now: 10_000, answer }
        const runtime = createSourceRuntime({
            store,
            http: fakeHttp(url => world.answer(url)),
            now: () => world.now,
            limits: { defaultRefreshIntervalMs: 60_000, ...limits },
        })
        await store.create({
            id: 'src',
            projectId: project.id,
            kind: 'site',
            name: 'park.example',
            autoNamed: true,
            address,
            createdByActorId: actor.id,
            now: world.now,
        })
        const again = async () => {
            world.now += 61_000
            await runtime.pollOnce()
            return (await store.get(project.id, 'src'))!
        }
        await runtime.pollOnce()
        const ours = () => store.setOurs(project.id, 'src', { actorId: actor.id, at: world.now })
        return {
            ...opened,
            store,
            world,
            again,
            ours,
            project,
            first: (await store.get(project.id, 'src'))!,
        }
    }
    const small = (url: URL): Answer =>
        url.pathname === '/'
            ? {
                  status: 200,
                  body: page(
                      'Welcome | City park',
                      '<a href="/rules">Rules</a>',
                      '<meta property="og:site_name" content="City park">'
                  ),
              }
            : url.pathname === '/rules'
              ? { status: 200, body: page('Rules', 'Bicycles are welcome.') }
              : { status: 404 }

    test('a service whose maintenance throws cannot stop other sources from refreshing', async () => {
        const opened = await openTestDatabase()
        try {
            const { project, actor } = await seedTestProject(opened.database, {
                name: 'Park',
                subjectId: 'u-maintain',
                displayName: 'Alice',
            })
            const store = createProjectSourceStore(opened.database)
            const http = fakeHttp(() => ({
                status: 200,
                headers: { 'content-type': 'text/html', etag: '"v1"' },
                body: '<html><head><title>Rules</title></head><body><main><p>Child bicycles allowed.</p></main></body></html>',
            }))
            const failures: unknown[] = []
            const runtime = createSourceRuntime({
                store,
                http,
                github: {
                    maintain: async () => {
                        throw new Error('maintenance exploded')
                    },
                } as never,
                now: () => 10_000,
                onError: error => failures.push(error),
            })
            await store.create({
                id: 'src-page',
                projectId: project.id,
                kind: 'page',
                name: 'Rules',
                address: 'https://park.example/rules',
                createdByActorId: actor.id,
                now: 10_000,
            })
            const report = await runtime.pollOnce()
            expect(report.updated).toBe(1)
            expect(await store.get(project.id, 'src-page')).toMatchObject({ state: 'ready' })
            expect(failures).toHaveLength(1)
        } finally {
            await opened.close()
        }
    })

    test('takes its own name', async () => {
        const { first, close } = await read(small)
        expect(first).toMatchObject({ state: 'ready', name: 'City park', documentCount: 2 })
        await close()
    })

    test('says when it is too large to be read whole', async () => {
        const { first, close } = await read(small, { maxDocumentsPerSource: 1 })
        expect(first).toMatchObject({ state: 'partly_read', problem: 'partial', documentCount: 1 })
        await close()
    })

    test('that moved elsewhere is read there, and is no longer ours', async () => {
        const { world, again, ours, close } = await read(small)
        await ours()
        expect((await again()).oursAt).not.toBeNull()
        world.answer = url =>
            url.hostname === 'park.example' && url.pathname === '/'
                ? { status: 301, headers: { location: 'https://elsewhere.example/' } }
                : small(url)
        const moved = await again()
        expect(moved).toMatchObject({ state: 'ready', documentCount: 2, oursAt: null })
        await close()
    })

    test('keeps the pages behind a home page that did not change', async () => {
        const { world, again, close } = await read(url =>
            url.pathname === '/'
                ? { ...small(url), headers: { 'content-type': 'text/html', etag: '"home"' } }
                : small(url)
        )
        world.answer = url => (url.pathname === '/' ? { status: 304 } : small(url))
        expect(await again()).toMatchObject({ state: 'ready', documentCount: 2 })
        await close()
    })

    test('keeps its copy, and names the problem, when nobody answers or nothing is there', async () => {
        const { world, again, close } = await read(small)
        world.answer = () => ({ status: 503 })
        expect(await again()).toMatchObject({
            state: 'failed',
            problem: 'unreachable',
            documentCount: 2,
        })
        await close()
        const gone = await read(() => ({ status: 404 }))
        expect(gone.first).toMatchObject({ state: 'failed', problem: 'missing' })
        await gone.close()
    })

    test('removed, it is erased by whoever runs next', async () => {
        const { store, world, project, close } = await read(small)
        await store.remove(project.id, 'src', world.now)
        // The server that hid it is gone; another one starts.
        world.now += sourceRemovalGraceMs + 1_000
        const next = createSourceRuntime({ store, http: fakeHttp(small), now: () => world.now })
        await next.pollOnce()
        expect(await store.restore(project.id, 'src', world.now, 0)).toBeNull()
        await close()
    })
})

describe('runIsolatedSourceShell', () => {
    test('searches read-only virtual files without host access, secrets, network, python, or js', async () => {
        const files = {
            '/sources/park/faq.md': '# Park FAQ\nChildren may bring a child bicycle.\n',
            '/sources/park/data.json': '{"open":"08:00","close":"20:00"}\n',
        }

        // rg works
        const rg = await runIsolatedSourceShell({ command: 'rg bicycle /sources', files })
        expect(rg.exitCode).toBe(0)
        expect(rg.stdout).toContain('child bicycle')

        // jq works
        const jq = await runIsolatedSourceShell({
            command: 'jq -r .open /sources/park/data.json',
            files,
        })
        expect(jq.exitCode).toBe(0)
        expect(jq.stdout.trim()).toBe('08:00')

        // Host filesystem is invisible
        const passwd = await runIsolatedSourceShell({ command: 'cat /etc/passwd', files })
        expect(passwd.exitCode).not.toBe(0)
        expect(passwd.stdout).toBe('')

        // Server environment variables are stripped
        process.env.POSTDOT_TEST_SECRET_TOKEN = 'super-secret-value'
        try {
            const env = await runIsolatedSourceShell({ command: 'env', files })
            expect(env.stdout).not.toContain('super-secret-value')
            expect(env.stdout).not.toContain('POSTDOT_TEST_SECRET_TOKEN')
        } finally {
            delete process.env.POSTDOT_TEST_SECRET_TOKEN
        }

        // Read-only filesystem blocks writes
        const write = await runIsolatedSourceShell({
            command: 'echo hacked > /sources/park/faq.md',
            files,
        })
        expect(write.exitCode).not.toBe(0)

        // No network, no Python, no JavaScript
        const py = await runIsolatedSourceShell({ command: 'python3 -c "print(1)"', files })
        expect(py.exitCode).not.toBe(0)
        const js = await runIsolatedSourceShell({ command: 'node -e "console.log(1)"', files })
        expect(js.exitCode).not.toBe(0)
        const curl = await runIsolatedSourceShell({ command: 'curl https://example.com', files })
        expect(curl.exitCode).not.toBe(0)

        // Output is capped
        const bigFiles = { '/sources/park/big.txt': 'line\n'.repeat(5_000) }
        const capped = await runIsolatedSourceShell({
            command: 'cat /sources/park/big.txt',
            files: bigFiles,
            limits: { maxOutputChars: 500 },
        })
        expect(capped.truncated).toBe(true)
        expect(capped.stdout.length).toBeLessThanOrEqual(500)
    })
})
