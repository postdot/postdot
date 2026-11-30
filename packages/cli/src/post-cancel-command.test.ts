import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

test('posts cancel cancels every scheduled channel of one post with the reviewed set', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-post-cancel-cli-'))
    const profile = { name: 'cancel', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_cancel')
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) => {
                expect(String(request)).toBe(
                    `${profile.origin}/api/projects/project/posts/post/cancel`
                )
                expect(init?.method).toBe('POST')
                expect(JSON.parse(String(init?.body))).toEqual({
                    expectedPublicationIds: ['first', 'second'],
                })
                return Response.json({
                    publications: [
                        { id: 'first', state: 'cancelled' },
                        { id: 'second', state: 'cancelled' },
                    ],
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
                'posts',
                'cancel',
                '--post',
                'post',
                '--expected-publications',
                'first,second',
            ],
            { from: 'user' }
        )
        expect(fetcher).toHaveBeenCalledTimes(1)
        expect(write.mock.calls.map(call => String(call[0])).join('')).toContain(
            '2 scheduled channels cancelled.'
        )
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
})
