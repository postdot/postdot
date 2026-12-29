import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mockCliApi } from './mock-cli-api'
import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const notice = (id: string, readAt: number | null, title: string) => ({
    id,
    projectId: 'p-1',
    sourceEventId: 'event-1',
    kind: 'publication_failed',
    severity: 'error',
    subject: { type: 'publication', id: 'pub-1' },
    title,
    body: `${title} body`,
    readAt,
    archivedAt: null,
    createdAt: 1_800_000_000_000,
    context: { projectName: 'Launch' },
})

const page = {
    notifications: [
        notice('n-1', null, 'Newsletter failed'),
        notice('n-2', 1_800_000_000_100, 'Blog live'),
    ],
    unreadCount: 1,
    totalUnreadCount: 1,
    nextCursor: 'cursor-2',
}

async function runAgainst(
    handler: (request: Request, url: URL) => Response,
    args: string[]
): Promise<{ output: string; requests: string[]; bodies: unknown[] }> {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-notifications-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_key'
    const requests: string[] = []
    const bodies: unknown[] = []
    using api = mockCliApi({
        async fetch(request) {
            const url = new URL(request.url)
            expect(request.headers.get('authorization')).toBe('Bearer postdot_pat_key')
            requests.push(`${request.method} ${url.pathname}${url.search}`)
            const text = await request.text()
            if (text !== '') bodies.push(JSON.parse(text))
            return handler(request, url)
        },
    })
    try {
        const written: string[] = []
        const quiet = process.stdout.write
        process.stdout.write = ((chunk: string | Uint8Array) => {
            written.push(String(chunk))
            return true
        }) as typeof process.stdout.write
        try {
            await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                ['--config-dir', join(dir, 'config'), '--base-url', api.origin, ...args],
                { from: 'user' }
            )
        } finally {
            process.stdout.write = quiet
        }
        return { output: written.join(''), requests, bodies }
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
}

test('notifications list reads one project inbox and keeps archived notices on request', async () => {
    const run = await runAgainst(
        () => jsonResponse(page),
        ['notifications', 'list', '--project', 'p-1', '--all', '--limit', '2']
    )
    expect(run.requests).toEqual(['GET /api/projects/p-1/notifications?view=all&limit=2'])
    expect(run.output).toContain('Newsletter failed')
    expect(run.output).toContain('Launch')
    expect(run.output).toContain('cursor-2')
})

test('notifications unread lists what is still unread and nothing else', async () => {
    const run = await runAgainst(() => jsonResponse(page), ['notifications', 'unread'])
    expect(run.requests).toEqual(['GET /api/notifications'])
    expect(run.output).toContain('Newsletter failed')
    expect(run.output).not.toContain('Blog live')
    const json = await runAgainst(() => jsonResponse(page), ['notifications', 'unread', '--json'])
    expect(JSON.parse(json.output)).toEqual({ ...page, notifications: [page.notifications[0]] })
})

test('notifications unread keeps the cursor on a page with no unread notices', async () => {
    const empty = await runAgainst(
        () => jsonResponse({ ...page, notifications: [page.notifications[1]] }),
        ['notifications', 'unread']
    )
    expect(empty.output).toContain('cursor-2')
    const next = await runAgainst(
        () => jsonResponse(page),
        ['notifications', 'unread', '--before', 'cursor-2']
    )
    expect(next.requests).toEqual(['GET /api/notifications?before=cursor-2'])
    expect(next.output).toContain('Newsletter failed')
})

test('notifications read, archive and set-preference write through the CLI', async () => {
    const read = await runAgainst(
        () => jsonResponse({ ...notice('n-1', 1, 'Newsletter failed') }),
        ['notifications', 'read', 'n-1']
    )
    expect(read.requests).toEqual(['POST /api/notifications/n-1/read'])

    const projectRead = await runAgainst(
        () => jsonResponse({ ...notice('n-1', 1, 'Newsletter failed') }),
        ['notifications', 'read', 'n-1', '--project', 'p-1']
    )
    expect(projectRead.requests).toEqual(['POST /api/projects/p-1/notifications/n-1/read'])

    const archive = await runAgainst(
        () => jsonResponse({ ...notice('n-1', 1, 'Newsletter failed') }),
        ['notifications', 'archive', 'n-1', '--project', 'p-1']
    )
    expect(archive.requests).toEqual(['POST /api/projects/p-1/notifications/n-1/archive'])

    const preference = await runAgainst(
        () => jsonResponse({ kind: 'publication_failed', inAppEnabled: false }),
        ['notifications', 'set-preference', 'publication_failed', 'off', '--project', 'p-1']
    )
    expect(preference.requests).toEqual([
        'PATCH /api/projects/p-1/notification-preferences/publication_failed',
    ])
    expect(preference.bodies).toEqual([{ inAppEnabled: false }])
})

test('notifications set-preference refuses a kind the API does not know', async () => {
    await expect(
        runAgainst(() => jsonResponse({}), ['notifications', 'set-preference', 'not_a_kind', 'on'])
    ).rejects.toThrow('Kind must be one of')
})
