import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mockCliApi } from './mock-cli-api'
import { createProgram } from './program'

async function run(origin: string, ...args: string[]) {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-bots-'))
    const previous = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_bot_key'
    let printed = ''
    const stdout = spyOn(process.stdout, 'write').mockImplementation(chunk => {
        printed += String(chunk)
        return true
    })
    try {
        await createProgram({ jsonErrors: true }).parseAsync(
            ['--config-dir', dir, '--base-url', origin, 'bots', ...args],
            { from: 'user' }
        )
        return printed.trim()
    } finally {
        stdout.mockRestore()
        if (previous === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previous
        rmSync(dir, { recursive: true, force: true })
    }
}

test('bots say prints only the new answer after the bot finishes reading', async () => {
    let message: unknown
    const base = '/api/assistant/dots/jo'
    using api = mockCliApi({
        async fetch(request) {
            const path = new URL(request.url).pathname
            if (path === base + '/messages' && request.method === 'POST') {
                message = await request.json()
                return Response.json({ lineId: 7 })
            }
            if (path === base) return Response.json({ seenLineId: 7, working: null })
            if (path === base + '/lines')
                return Response.json({
                    lines: [
                        { id: 6, author: 'dot', kind: 'said', text: 'Old answer' },
                        { id: 7, author: 'person', kind: 'said', text: 'When?' },
                        { id: 8, author: 'dot', kind: 'said', text: 'On Tuesday.' },
                    ],
                })
            return new Response(null, { status: 404 })
        },
    })
    const answer = await run(api.origin, 'say', '--id', 'jo', '--text', 'When?')
    expect(message).toEqual({ text: 'When?' })
    expect(answer).toBe('On Tuesday.')
})

test('memory and wake-up commands target the chosen bot and entry', async () => {
    using api = mockCliApi({
        async fetch(request) {
            return Response.json({
                path: new URL(request.url).pathname,
                method: request.method,
                body: await request.json().catch(() => null),
            })
        },
    })
    expect(
        JSON.parse(
            await run(
                api.origin,
                'request-permissions',
                '--id',
                'jo',
                '--project',
                'all',
                '--to',
                'alone'
            )
        )
    ).toEqual({
        path: '/api/assistant/dots/jo/permissions',
        method: 'POST',
        body: { project: 'all', to: 'alone' },
    })
    expect(
        JSON.parse(
            await run(
                api.origin,
                'memory',
                'correct',
                '--id',
                'jo',
                '--entry',
                'fact',
                '--statement',
                'Tuesday'
            )
        )
    ).toEqual({
        path: '/api/assistant/dots/jo/memory/fact',
        method: 'PATCH',
        body: { statement: 'Tuesday' },
    })
    expect(
        JSON.parse(
            await run(api.origin, 'wakeups', 'stop', '--id', 'jo', '--waking', 'alarm', '--confirm')
        )
    ).toMatchObject({
        path: '/api/assistant/dots/jo/waking/alarm',
        method: 'DELETE',
    })
})
