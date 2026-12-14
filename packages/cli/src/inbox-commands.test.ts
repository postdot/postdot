import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const page = {
    comments: [
        {
            id: 'at://did:plc:ada/app.bsky.feed.post/one',
            publicationId: 'pub-1',
            channelId: 'ch-1',
            channelName: 'Bluesky',
            provider: 'bluesky',
            authorName: null,
            authorHandle: 'ada.test',
            body: 'Any plans for podcasts?',
            publishedAt: 1_800_000_002_000,
            replied: false,
            replyCount: 0,
            parentPublicationSnippet: 'Release notes',
            canReply: true,
        },
    ],
    total: 3,
    unrepliedCount: 2,
    nextOffset: 3,
}

test('inbox list sends the filters and prints the project inbox', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-inbox-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_key'
    const queries: [string, string][][] = []
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            const url = new URL(request.url)
            expect(request.headers.get('authorization')).toBe('Bearer postdot_pat_key')
            expect(`${request.method} ${url.pathname}`).toBe('GET /api/projects/proj-1/inbox')
            queries.push([...url.searchParams])
            return jsonResponse(page)
        },
    })
    try {
        const run = async (args: string[]) => {
            const written: string[] = []
            const quiet = process.stdout.write
            process.stdout.write = ((chunk: string | Uint8Array) => {
                written.push(String(chunk))
                return true
            }) as typeof process.stdout.write
            try {
                await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                    [
                        '--config-dir',
                        join(dir, 'config'),
                        '--base-url',
                        server.url.origin,
                        '--json',
                        ...args,
                    ],
                    { from: 'user' }
                )
            } finally {
                process.stdout.write = quiet
            }
            return written.join('')
        }

        const json = await run([
            'inbox',
            'list',
            '--project',
            'proj-1',
            '--channel',
            'ch-1',
            '--status',
            'unreplied',
            '--search',
            'podcast',
            '--limit',
            '3',
            '--offset',
            '1',
        ])
        expect(JSON.parse(json)).toEqual(page)
        expect(queries[0]).toEqual([
            ['channelId', 'ch-1'],
            ['status', 'unreplied'],
            ['q', 'podcast'],
            ['limit', '3'],
            ['offset', '1'],
        ])

        await run(['inbox', 'list', '--project', 'proj-1'])
        // Omitted filters stay off the request, so the API answers with its own defaults.
        expect(queries[1]).toEqual([])
    } finally {
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('inbox list prints a readable summary without --json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-inbox-human-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_key'
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () => jsonResponse(page),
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
                [
                    '--config-dir',
                    join(dir, 'config'),
                    '--base-url',
                    server.url.origin,
                    'inbox',
                    'list',
                    '--project',
                    'proj-1',
                ],
                { from: 'user' }
            )
        } finally {
            process.stdout.write = quiet
        }
        const text = written.join('')
        expect(text).toContain('3 comments, 2 unreplied.')
        expect(text).toContain('Bluesky  ada.test  [unreplied]  Any plans for podcasts?')
        expect(text).toContain('--offset 3')
    } finally {
        server.stop(true)
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})
