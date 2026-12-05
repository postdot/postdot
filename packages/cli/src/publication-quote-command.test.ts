import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

test('publications save --quote-url keeps the saved channel version when the input omits it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-quote-cli-'))
    const profile = { name: 'quote', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_quote')
    const inputFile = join(directory, 'input.json')
    writeFileSync(inputFile, JSON.stringify({ expectedRevision: 3 }))
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const requests: { url: string; method: string; body?: unknown }[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) => {
                const method = init?.method ?? 'GET'
                requests.push({
                    url: String(request),
                    method,
                    ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
                })
                return Response.json({
                    editor: {
                        draft: {
                            revision: method === 'GET' ? 3 : 4,
                            content: { text: 'Saved text', media: [] },
                        },
                    },
                })
            },
            { preconnect: fetch.preconnect }
        )
    )
    try {
        await createProgram().parseAsync(
            [
                '--config-dir',
                directory,
                '--profile',
                profile.name,
                'publications',
                'save',
                '--publication',
                'publication',
                '--input',
                inputFile,
                '--quote-url',
                'https://bsky.app/profile/alice.bsky.social/post/3kq',
            ],
            { from: 'user' }
        )
        expect(requests.map(item => item.method)).toEqual(['GET', 'PATCH'])
        expect(requests[0]!.url).toStartWith(
            `${profile.origin}/api/projects/project/publications/publication/editor`
        )
        expect(requests[1]!.body).toEqual({
            expectedRevision: 3,
            targetContent: {
                text: 'Saved text',
                media: [],
                quoteUrl: 'https://bsky.app/profile/alice.bsky.social/post/3kq',
            },
        })
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
})

test('posts pending-quotes add and remove call the pending quote endpoints of the post', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-pending-quote-cli-'))
    const profile = { name: 'pending', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_pending')
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const requests: { url: string; method: string; body?: unknown }[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) => {
                requests.push({
                    url: String(request),
                    method: init?.method ?? 'GET',
                    ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
                })
                return Response.json({ pendingQuotes: [] })
            },
            { preconnect: fetch.preconnect }
        )
    )
    const run = (args: string[]) =>
        createProgram().parseAsync(
            [
                '--config-dir',
                directory,
                '--profile',
                profile.name,
                'posts',
                'pending-quotes',
                ...args,
            ],
            { from: 'user' }
        )
    try {
        await run(['add', '--post', 'post', '--label', 'Team account', '--text', 'Worth a read'])
        await run(['remove', '--post', 'post', '--quote', 'quote-1'])
        expect(requests).toEqual([
            {
                url: `${profile.origin}/api/projects/project/posts/post/pending-quotes`,
                method: 'POST',
                body: { label: 'Team account', text: 'Worth a read' },
            },
            {
                url: `${profile.origin}/api/projects/project/posts/post/pending-quotes/quote-1`,
                method: 'DELETE',
            },
        ])
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
})
