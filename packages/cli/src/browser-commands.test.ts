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
