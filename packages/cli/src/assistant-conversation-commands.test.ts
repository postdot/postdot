import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mockCliApi } from './mock-cli-api'
import { cliCoveredOperationIds } from './operation-parity'
import { createProgram } from './program'

/**
 * `postdot assistant conversation ...` drives the one shared HTTP contract, so every command
 * must reach the documented route with the documented query or body, and a destructive command
 * must demand `--confirm` before it sends anything.
 */

const directory = mkdtempSync(join(tmpdir(), 'postdot-cli-shared-conversations-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

const fixtures: readonly [readonly string[], string, Record<string, string>, unknown][] = [
    [
        // With --project, list uses the project-qualified route a restricted key may call.
        ['assistant', 'conversation', 'list', '--project', 'proj-1', '--channel', 'ch-1'],
        'GET /api/projects/proj-1/assistant/shared/conversations',
        { channel: 'ch-1' },
        null,
    ],
    [['assistant', 'conversation', 'list'], 'GET /api/assistant/shared/conversations', {}, null],
    [
        ['assistant', 'conversation', 'join', '--confirm', '--conversation', 'c1'],
        'POST /api/assistant/shared/conversations/c1/participants',
        {},
        {},
    ],
    [
        ['assistant', 'conversation', 'leave', '--confirm', '--conversation', 'c1'],
        'DELETE /api/assistant/shared/conversations/c1/participants/me',
        {},
        null,
    ],
    [
        [
            'assistant',
            'conversation',
            'update',
            '--confirm',
            '--conversation',
            'c1',
            '--revision',
            '3',
            '--reasoning-level',
            'default',
            '--project-ids',
            'p1,p2',
        ],
        'PATCH /api/assistant/shared/conversations/c1',
        {},
        { revision: 3, reasoningLevel: null, projectIds: ['p1', 'p2'] },
    ],
    [
        ['assistant', 'conversation', 'search', '--query', 'almanac', '--channel', 'ch-1'],
        'GET /api/assistant/shared/search',
        { q: 'almanac', channel: 'ch-1' },
        null,
    ],
    [
        ['assistant', 'conversation', 'get', '--conversation', 'c1'],
        'GET /api/assistant/shared/conversations/c1',
        {},
        null,
    ],
    [
        ['assistant', 'conversation', 'history', '--conversation', 'c1', '--after', '4'],
        'GET /api/assistant/shared/conversations/c1/messages',
        { after: '4' },
        null,
    ],
    [
        ['assistant', 'conversation', 'status', '--conversation', 'c1'],
        'GET /api/assistant/shared/conversations/c1/status',
        {},
        null,
    ],
    [
        [
            'assistant',
            'conversation',
            'create',
            '--confirm',
            '--title',
            'Launch plan',
            '--connection',
            'conn-1',
            '--model',
            'm1',
            '--reasoning-level',
            'low',
            '--project-ids',
            'p1,p2',
        ],
        'POST /api/assistant/shared/conversations',
        {},
        {
            title: 'Launch plan',
            connectionId: 'conn-1',
            model: 'm1',
            reasoningLevel: 'low',
            projectIds: ['p1', 'p2'],
        },
    ],
    [
        [
            'assistant',
            'conversation',
            'send',
            '--conversation',
            'c1',
            '--send-id',
            's1',
            '--message',
            'Hello',
        ],
        'POST /api/assistant/shared/conversations/c1/messages',
        {},
        { sendId: 's1', content: 'Hello' },
    ],
    [
        [
            'assistant',
            'conversation',
            'decide',
            '--confirm',
            '--conversation',
            'c1',
            '--position',
            '7',
            '--call-id',
            'call-9',
        ],
        'POST /api/assistant/shared/conversations/c1/approvals/call-9/approve',
        {},
        { position: 7 },
    ],
    [
        ['assistant', 'conversation', 'inbox', '--unread'],
        'GET /api/assistant/shared/inbox',
        { unread: 'true' },
        null,
    ],
    [['assistant', 'conversation', 'models'], 'GET /api/assistant/shared/models', {}, null],
    [
        ['assistant', 'conversation', 'mentions', '--conversation', 'c1'],
        'GET /api/assistant/shared/mention-candidates',
        { conversationId: 'c1' },
        null,
    ],
]

for (const [args, route, query, body] of fixtures) {
    test(`assistant conversation ${args.slice(2, 3).join(' ')} sends the expected request`, async () => {
        const received: { route: string; query: [string, string][]; body: unknown }[] = []
        using api = mockCliApi({
            async fetch(request) {
                const url = new URL(request.url)
                received.push({
                    route: `${request.method} ${url.pathname}`,
                    query: [...url.searchParams],
                    body: await request.json().catch(() => null),
                })
                return Response.json({ ok: true })
            },
        })
        const previousKey = process.env.POSTDOT_API_KEY
        process.env.POSTDOT_API_KEY = 'postdot_pat_key'
        const original = process.stdout.write
        process.stdout.write = (() => true) as typeof process.stdout.write
        try {
            await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                [
                    '--config-dir',
                    join(directory, 'config'),
                    '--base-url',
                    api.origin,
                    '--json',
                    ...args,
                ],
                { from: 'user' }
            )
        } finally {
            process.stdout.write = original
            if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
            else process.env.POSTDOT_API_KEY = previousKey
        }
        expect(received).toHaveLength(1)
        expect(received[0]?.route).toBe(route)
        expect(Object.fromEntries(received[0]!.query)).toEqual(query)
        if (body !== null) expect(received[0]?.body).toEqual(body)
        if (args[2] === 'decide')
            expect(cliCoveredOperationIds).toContain('decideSharedAssistantEffect')
    })
}

test('a destructive shared conversation command refuses to run without confirmation', async () => {
    let requests = 0
    using api = mockCliApi({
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
                    api.origin,
                    'assistant',
                    'conversation',
                    'delete',
                    '--conversation',
                    'c1',
                    '--revision',
                    '2',
                ],
                { from: 'user' }
            )
        ).rejects.toThrow(/confirm/i)
    } finally {
        process.stdout.write = original
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
    }
    expect(requests).toBe(0)
})
