import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProgram } from './program'

/**
 * `postdot browser sign-out` drives the one project browser HTTP contract:
 * it must reach the session clear route with `confirm: true`, and refuse to
 * send anything until `--confirm` is given.
 */

const directory = mkdtempSync(join(tmpdir(), 'postdot-cli-browser-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

async function run(args: string[], handler: (request: Request) => Response, captured?: string[]) {
    const received: { route: string; body: unknown }[] = []
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            received.push({
                route: `${request.method} ${new URL(request.url).pathname}`,
                body: await request.json().catch(() => null),
            })
            return handler(request)
        },
    })
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_key'
    const original = process.stdout.write
    process.stdout.write = ((chunk: string | Uint8Array) => {
        captured?.push(String(chunk))
        return true
    }) as typeof process.stdout.write
    try {
        await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
            ['--config-dir', join(directory, 'config'), '--base-url', server.url.origin, ...args],
            { from: 'user' }
        )
    } finally {
        process.stdout.write = original
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
    }
    return received
}

test('browser tabs reads the saved project strip without writing', async () => {
    const captured: string[] = []
    const received = await run(
        ['browser', 'tabs', '--project', 'proj-1'],
        () =>
            Response.json({
                projectId: 'proj-1',
                sessionName: 'default',
                activeOrdinal: 2,
                tabs: [
                    {
                        ordinal: 1,
                        url: 'https://blog.example/draft',
                        title: 'Draft',
                        source: 'user',
                        lastActiveAt: 1,
                        createdAt: 1,
                        updatedAt: 1,
                    },
                    {
                        ordinal: 2,
                        url: 'https://mail.example/inbox',
                        title: '',
                        source: 'user',
                        lastActiveAt: 2,
                        createdAt: 2,
                        updatedAt: 2,
                    },
                ],
            }),
        captured
    )
    expect(received).toEqual([{ route: 'GET /api/projects/proj-1/browser/tabs', body: null }])
    const rendered = captured.join('')
    expect(rendered).toContain('1. Draft - https://blog.example/draft\n')
    expect(rendered).toContain('2. https://mail.example/inbox (active)\n')
    // Each URL prints once, even when the tab has no title to show instead.
    expect(rendered.split('https://mail.example/inbox')).toHaveLength(2)
})

test('browser sign-out sends confirm:true to the named project session clear route', async () => {
    const received = await run(
        ['browser', 'sign-out', '--project', 'proj-1', '--session', 'my-blog', '--confirm'],
        () =>
            Response.json({
                projectId: 'proj-1',
                name: 'my-blog',
                signedOut: true,
                wasSignedIn: true,
            })
    )
    expect(received).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/sessions/my-blog/clear',
            body: { confirm: true },
        },
    ])
})

test('browser sign-out defaults to the default session', async () => {
    const received = await run(['browser', 'sign-out', '--project', 'proj-1', '--confirm'], () =>
        Response.json({
            projectId: 'proj-1',
            name: 'default',
            signedOut: true,
            wasSignedIn: false,
        })
    )
    expect(received).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/sessions/default/clear',
            body: { confirm: true },
        },
    ])
})

test('browser sign-out refuses to run without confirmation', async () => {
    let requests = 0
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch() {
            requests += 1
            return Response.json({ ok: true })
        },
    })
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_key'
    const original = process.stdout.write
    process.stdout.write = (() => true) as typeof process.stdout.write
    try {
        await expect(
            createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                [
                    '--config-dir',
                    join(directory, 'config'),
                    '--base-url',
                    server.url.origin,
                    'browser',
                    'sign-out',
                    '--project',
                    'proj-1',
                ],
                { from: 'user' }
            )
        ).rejects.toThrow(/confirm/i)
    } finally {
        process.stdout.write = original
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
    }
    expect(requests).toBe(0)
})

test('browser status prints the access level and the start queue', async () => {
    const captured: string[] = []
    const received = await run(
        ['browser', 'status', '--project', 'proj-1'],
        () =>
            Response.json({
                projectId: 'proj-1',
                access: 'owners',
                sessions: [{ name: 'default', createdAt: 1, updatedAt: 2 }],
                queue: { live: 1, waiting: 2, maxLive: 6, maxWaiting: 16, maxWaitMs: 30_000 },
            }),
        captured
    )
    expect(received).toEqual([{ route: 'GET /api/projects/proj-1/browser', body: null }])
    const rendered = captured.join('')
    expect(rendered).toContain('Only project owners open this browser.')
    expect(rendered).toContain('Sessions: default.')
    expect(rendered).toContain('Live starts: 1 of 6. Waiting: 2 of 16.')
})

test('browser tab open writes the project strip and reports where it landed', async () => {
    const captured: string[] = []
    const received = await run(
        [
            'browser',
            'tab',
            'open',
            'https://blog.example/draft',
            '--project',
            'proj-1',
            '--title',
            'Draft',
        ],
        () =>
            Response.json({
                projectId: 'proj-1',
                sessionName: 'default',
                activeOrdinal: 1,
                tabs: [],
                tab: {
                    ordinal: 1,
                    url: 'https://blog.example/draft',
                    title: 'Draft',
                    source: 'user',
                    lastActiveAt: 1,
                    createdAt: 1,
                    updatedAt: 1,
                },
                materialization: 'navigated',
            }),
        captured
    )
    expect(received).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/tabs',
            body: { url: 'https://blog.example/draft', session: 'default', title: 'Draft' },
        },
    ])
    expect(captured.join('')).toContain(
        'Opened https://blog.example/draft as tab 1 of the default browser session.'
    )
})

test('browser tab close deletes one ordinal and browser back posts to its own route', async () => {
    const closed = await run(['browser', 'tab', 'close', '2', '--project', 'proj-1'], () =>
        Response.json({
            projectId: 'proj-1',
            sessionName: 'default',
            activeOrdinal: 1,
            tabs: [
                {
                    ordinal: 1,
                    url: 'https://blog.example/draft',
                    title: 'Draft',
                    source: 'user',
                    lastActiveAt: 1,
                    createdAt: 1,
                    updatedAt: 1,
                },
            ],
        })
    )
    expect(closed).toEqual([{ route: 'DELETE /api/projects/proj-1/browser/tabs/2', body: null }])

    const back = await run(['browser', 'back', '--project', 'proj-1'], () =>
        Response.json({
            projectId: 'proj-1',
            name: 'default',
            direction: 'back',
            url: 'https://blog.example/',
        })
    )
    expect(back).toEqual([
        { route: 'POST /api/projects/proj-1/browser/history/back', body: { session: 'default' } },
    ])
})

test('settings browser-access reads and writes the Project browser access value', async () => {
    const readOutput: string[] = []
    const read = await run(
        ['settings', 'browser-access', '--json'],
        () =>
            Response.json({
                features: [{ key: 'example', enabled: false }],
                browserReadiness: {
                    state: 'not_configured',
                    label: 'Browser not set up',
                    lastError: null,
                    setupUrl: 'https://postdot.app/docs/installation',
                },
                browserAccess: { access: 'editors', label: 'Editors and owners' },
            }),
        readOutput
    )
    expect(read).toEqual([{ route: 'GET /api/settings/labs', body: null }])
    expect(JSON.parse(readOutput.join(''))).toEqual({
        browserAccess: { access: 'editors', label: 'Editors and owners' },
    })

    const writeOutput: string[] = []
    const written = await run(
        ['settings', 'browser-access', 'owners', '--json'],
        () =>
            Response.json({
                features: [{ key: 'example', enabled: false }],
                browserReadiness: {
                    state: 'not_configured',
                    label: 'Browser not set up',
                    lastError: null,
                    setupUrl: 'https://postdot.app/docs/installation',
                },
                browserAccess: { access: 'owners', label: 'Owners only' },
            }),
        writeOutput
    )
    expect(written).toEqual([
        { route: 'PUT /api/settings/labs', body: { features: [], browserAccess: 'owners' } },
    ])
    expect(JSON.parse(writeOutput.join(''))).toEqual({
        browserAccess: { access: 'owners', label: 'Owners only' },
    })
})

test('browser open, forward, reload and tab activate each post to their own route', async () => {
    const opened = await run(
        ['browser', 'open', 'https://blog.example/', '--project', 'proj-1'],
        () =>
            Response.json({
                projectId: 'proj-1',
                name: 'default',
                url: 'https://blog.example/',
            })
    )
    expect(opened).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/navigate',
            body: { url: 'https://blog.example/', session: 'default' },
        },
    ])

    const forward = await run(['browser', 'forward', '--project', 'proj-1'], () =>
        Response.json({
            projectId: 'proj-1',
            name: 'default',
            direction: 'forward',
            url: 'https://blog.example/next',
        })
    )
    expect(forward).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/history/forward',
            body: { session: 'default' },
        },
    ])

    const reloaded = await run(['browser', 'reload', '--project', 'proj-1'], () =>
        Response.json({
            projectId: 'proj-1',
            name: 'default',
            url: 'https://blog.example/next',
        })
    )
    expect(reloaded).toEqual([
        { route: 'POST /api/projects/proj-1/browser/reload', body: { session: 'default' } },
    ])

    const activated = await run(['browser', 'tab', 'activate', '2', '--project', 'proj-1'], () =>
        Response.json({
            projectId: 'proj-1',
            sessionName: 'default',
            tab: {
                ordinal: 2,
                url: 'https://mail.example/inbox',
                title: '',
                source: 'user',
                lastActiveAt: 2,
                createdAt: 2,
                updatedAt: 2,
            },
            materialization: 'live',
        })
    )
    expect(activated).toEqual([
        { route: 'POST /api/projects/proj-1/browser/tabs/2/activate', body: null },
    ])
})

test('browser start reports a queued position and queue commands drive the ticket', async () => {
    const captured: string[] = []
    const started = await run(
        ['browser', 'start', '--project', 'proj-1', '--session', 'blog'],
        () =>
            new Response(
                JSON.stringify({
                    projectId: 'proj-1',
                    name: 'blog',
                    state: 'queued',
                    ticket: 'ticket-1',
                    position: 2,
                    waiting: 3,
                    maxWaitMs: 30_000,
                    waitMsRemaining: 29_000,
                }),
                { status: 202, headers: { 'content-type': 'application/json' } }
            ),
        captured
    )
    expect(started).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/sessions',
            body: { name: 'blog' },
        },
    ])
    expect(captured.join('')).toContain('Starting the browser, position 2')
    expect(captured.join('')).toContain('ticket-1')

    const statusCaptured: string[] = []
    const status = await run(
        ['browser', 'queue', 'status', 'ticket-1', '--project', 'proj-1'],
        () =>
            Response.json({
                projectId: 'proj-1',
                ticket: 'ticket-1',
                state: 'live',
                position: 0,
                waiting: 0,
                maxWaitMs: 30_000,
                waitMsRemaining: 30_000,
            }),
        statusCaptured
    )
    expect(status).toEqual([
        { route: 'GET /api/projects/proj-1/browser/sessions/queue/ticket-1', body: null },
    ])
    expect(statusCaptured.join('')).toContain('live')

    const cancelled = await run(
        ['browser', 'queue', 'cancel', 'ticket-1', '--project', 'proj-1'],
        () =>
            Response.json({
                projectId: 'proj-1',
                state: 'cancelled',
                position: 0,
                waiting: 0,
                maxWaitMs: 30_000,
                waitMsRemaining: 0,
            })
    )
    expect(cancelled).toEqual([
        {
            route: 'POST /api/projects/proj-1/browser/sessions/queue/cancel',
            body: { ticket: 'ticket-1' },
        },
    ])
})
