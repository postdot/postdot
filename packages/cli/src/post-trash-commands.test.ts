import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, saveCredential } from './configuration'
import { createProgram } from './program'

async function run(
    args: readonly string[],
    respond: (url: string, init: RequestInit | undefined) => Response
) {
    const directory = mkdtempSync(join(tmpdir(), 'postdot-post-trash-cli-'))
    const profile = { name: 'trash', origin: 'https://postdot.example', project: 'project' }
    addProfile({ configDir: directory }, profile)
    saveCredential({ configDir: directory }, profile, 'postdot_pat_trash')
    const write = spyOn(process.stdout, 'write').mockImplementation(() => true)
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
        Object.assign(
            async (request: string | URL | Request, init?: RequestInit) =>
                respond(String(request), init),
            { preconnect: fetch.preconnect }
        )
    )
    try {
        await createProgram().parseAsync(
            ['--config-dir', directory, '--profile', profile.name, ...args],
            { from: 'user' }
        )
        expect(fetcher).toHaveBeenCalledTimes(1)
        return write.mock.calls.map(call => String(call[0])).join('')
    } finally {
        fetcher.mockRestore()
        write.mockRestore()
        rmSync(directory, { recursive: true, force: true })
    }
}

test('posts duplicate requests a localized copy title', async () => {
    await run(['posts', 'duplicate', '--post', 'post', '--locale', 'ja'], (_, init) => {
        expect(JSON.parse(String(init?.body))).toEqual({ locale: 'ja' })
        return Response.json({ post: { id: 'copy' }, publications: [] })
    })
})

test('posts delete moves a post to the trash with the reviewed published channels', async () => {
    const printed = await run(
        ['posts', 'delete', '--post', 'post', '--expected-published', 'first'],
        (url, init) => {
            expect(url).toBe('https://postdot.example/api/projects/project/posts/post')
            expect(init?.method).toBe('DELETE')
            expect(JSON.parse(String(init?.body))).toEqual({
                expectedPublishedPublicationIds: ['first'],
            })
            return Response.json({
                post: { id: 'post', deletedAt: 0, purgeAt: Date.UTC(2026, 11, 31) },
            })
        }
    )
    expect(printed).toContain('Post post moved to the trash until 2026-12-31T00:00:00.000Z.')
})

test('posts restore brings a post back from the trash', async () => {
    const printed = await run(['posts', 'restore', '--post', 'post'], (url, init) => {
        expect(url).toBe('https://postdot.example/api/projects/project/posts/post/restore')
        expect(init?.method).toBe('POST')
        return Response.json({ restored: true })
    })
    expect(printed).toContain('Post post restored.')
})

test('projects policy set lets editors remove published posts', async () => {
    const printed = await run(
        ['projects', 'policy', 'set', '--editors-remove-published', 'on', '--confirm'],
        (url, init) => {
            expect(url).toBe('https://postdot.example/api/projects/project/policy')
            expect(init?.method).toBe('PUT')
            expect(JSON.parse(String(init?.body))).toEqual({
                editorsCanRemovePublishedPosts: true,
            })
            return Response.json({ policy: { editorsCanRemovePublishedPosts: true } })
        }
    )
    expect(printed).toContain('"editorsCanRemovePublishedPosts": true')
})

test('projects policy set changes only how late a post may leave', async () => {
    for (const [given, sent] of [
        ['90', 90],
        ['always', null],
    ] as const)
        await run(['projects', 'policy', 'set', '--late-limit', given, '--confirm'], (_, init) => {
            expect(JSON.parse(String(init?.body))).toEqual({ latePostLimitMinutes: sent })
            return Response.json({
                policy: { editorsCanRemovePublishedPosts: false, latePostLimitMinutes: sent },
            })
        })
})

test('settings trash set changes the retention for every project', async () => {
    const printed = await run(
        ['settings', 'trash', 'set', '--post-retention-days', '14'],
        (url, init) => {
            expect(url).toBe('https://postdot.example/api/settings/trash')
            expect(init?.method).toBe('PUT')
            expect(JSON.parse(String(init?.body))).toEqual({ postRetentionDays: 14 })
            return Response.json({ postRetentionDays: 14 })
        }
    )
    expect(printed).toContain('Deleted posts now stay in the trash for 14 days.')
})

test('settings updates turns the server update check off and on', async () => {
    const off = await run(['settings', 'updates', 'set', '--no-check-for-updates'], (url, init) => {
        expect(url).toBe('https://postdot.example/api/settings/updates')
        expect(init?.method).toBe('PUT')
        expect(JSON.parse(String(init?.body))).toEqual({ checkForUpdates: false })
        return Response.json({ checkForUpdates: false })
    })
    expect(off).toContain('Update notice setting saved.')

    const read = await run(['settings', 'updates', 'get'], () =>
        Response.json({ checkForUpdates: true })
    )
    expect(read).toContain('Update notice: on')
})

test('settings updates latest reports the release the server checked for', async () => {
    const found = await run(['settings', 'updates', 'latest'], url => {
        expect(url).toBe('https://postdot.example/api/settings/updates/latest')
        return Response.json({
            latest: {
                version: '0.8.0',
                notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.8.0',
                summary: 'A calmer top bar.',
            },
        })
    })
    expect(found).toContain('Latest release: 0.8.0')

    const quiet = await run(['settings', 'updates', 'latest'], () =>
        Response.json({ latest: null })
    )
    expect(quiet).toContain('No release answer')
})
