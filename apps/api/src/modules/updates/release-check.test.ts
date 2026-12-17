import { describe, expect, it } from 'bun:test'

import type { InstallationUpdateSettingsStore } from '@postdot/db'

import {
    createUpdateStatusReader,
    latestReleaseUrl,
    summarizeReleaseBody,
    updateCheckTtlMs,
    type ReleaseFetcher,
} from './release-check'

const hour = 60 * 60 * 1000

/** A settings row an administrator can turn off between two reads. */
function updateSettings(checkForUpdates: boolean) {
    let current = checkForUpdates
    const store: InstallationUpdateSettingsStore = {
        read: async () => ({ checkForUpdates: current, updatedAt: null }),
        write: async input => {
            current = input.checkForUpdates
            return { checkForUpdates: current, updatedAt: null }
        },
    }
    return { store, turnOff: () => (current = false), turnOn: () => (current = true) }
}

function releaseResponse() {
    return Response.json({
        tag_name: 'v0.8.0',
        html_url: 'https://github.com/postdot/postdot/releases/tag/v0.8.0',
        body: '## Smaller header\n\nA calmer top bar. Nothing else moved.',
        prerelease: false,
        draft: false,
    })
}

describe('update check', () => {
    it('asks GitHub once and answers every read from the cache for half a day', async () => {
        const calls: { url: string; init: RequestInit | undefined }[] = []
        const fetcher: ReleaseFetcher = async (url, init) => {
            calls.push({ url, init })
            return releaseResponse()
        }
        let now = Date.UTC(2026, 11, 9, 9)
        const reader = createUpdateStatusReader({
            settings: updateSettings(true).store,
            fetcher,
            now: () => now,
        })

        expect(await reader.latest()).toEqual({
            version: '0.8.0',
            notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.8.0',
            summary: 'Smaller header A calmer top bar. Nothing else moved.',
        })
        now += 11 * hour
        expect((await reader.latest())?.version).toBe('0.8.0')
        expect(calls).toHaveLength(1)

        // The last half day elapsed: the next read asks again.
        now += hour
        expect((await reader.latest())?.version).toBe('0.8.0')
        expect(calls).toHaveLength(2)
        expect(calls[0]?.url).toBe(latestReleaseUrl)
        expect(calls[0]?.init?.headers).toEqual({
            accept: 'application/vnd.github+json',
            'user-agent': 'Postdot',
        })
        expect(updateCheckTtlMs).toBe(12 * hour)
    })

    it('shares one request when several people open Studio at the same moment', async () => {
        let calls = 0
        const fetcher: ReleaseFetcher = async () => {
            calls += 1
            return releaseResponse()
        }
        const reader = createUpdateStatusReader({
            settings: updateSettings(true).store,
            fetcher,
            now: () => 1,
        })
        const answers = await Promise.all([reader.latest(), reader.latest(), reader.latest()])
        expect(answers.map(answer => answer?.version)).toEqual(['0.8.0', '0.8.0', '0.8.0'])
        expect(calls).toBe(1)
    })

    it('asks nothing while an administrator turned the check off', async () => {
        let calls = 0
        const fetcher: ReleaseFetcher = async () => {
            calls += 1
            return releaseResponse()
        }
        const settings = updateSettings(false)
        const reader = createUpdateStatusReader({
            settings: settings.store,
            fetcher,
            now: () => 1,
        })

        expect(await reader.latest()).toBeNull()
        expect(calls).toBe(0)

        // A warm cache does not outlive the switch: turning it off silences the next read.
        settings.turnOn()
        expect((await reader.latest())?.version).toBe('0.8.0')
        settings.turnOff()
        expect(await reader.latest()).toBeNull()
        expect(calls).toBe(1)
    })

    it('stays quiet and asks once when GitHub cannot be reached', async () => {
        let calls = 0
        const fetcher: ReleaseFetcher = async () => {
            calls += 1
            throw new Error('offline')
        }
        let now = 0
        const reader = createUpdateStatusReader({
            settings: updateSettings(true).store,
            fetcher,
            now: () => now,
        })

        expect(await reader.latest()).toBeNull()
        now += hour
        expect(await reader.latest()).toBeNull()
        // The failed answer is remembered like a real one, so a page reload cannot retry it.
        expect(calls).toBe(1)
    })

    it('ignores an answer it cannot announce', async () => {
        const answers: unknown[] = [
            new Response('rate limited', { status: 403 }),
            Response.json({ tag_name: 'v0.8.0', prerelease: true }),
            Response.json({ tag_name: 'v0.8.0', draft: true }),
            Response.json({ tag_name: '0.8.0-alpha.1' }),
            Response.json({ tag_name: 'edge-1234567' }),
            Response.json({ tag_name: 'nightly' }),
            Response.json({}),
            new Response('not json', { status: 200 }),
        ]
        for (const answer of answers) {
            const reader = createUpdateStatusReader({
                settings: updateSettings(true).store,
                fetcher: async () => answer as Response,
                now: () => 1,
            })
            expect(await reader.latest()).toBeNull()
        }
    })

    it('keeps the release page for a version it validated, never one from the answer', async () => {
        const reader = createUpdateStatusReader({
            settings: updateSettings(true).store,
            fetcher: async () =>
                Response.json({ tag_name: '0.8.0', html_url: 'javascript:alert(1)' }),
            now: () => 1,
        })
        expect(await reader.latest()).toEqual({
            version: '0.8.0',
            notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.8.0',
            summary: '',
        })
    })
})

describe('release summary', () => {
    it('keeps two plain sentences and clips a long one', () => {
        expect(
            summarizeReleaseBody('## What changed\n\n- Calm notice.\n- `postdot doctor` helps.')
        ).toBe('What changed Calm notice. postdot doctor helps.')
        expect(summarizeReleaseBody('Only one sentence, with an — dash.')).toBe(
            'Only one sentence, with an - dash.'
        )
        expect(summarizeReleaseBody(null)).toBe('')
        expect(summarizeReleaseBody('')).toBe('')
        const long = `${'word '.repeat(80)}tail.`
        const summary = summarizeReleaseBody(long)
        expect(summary.length).toBeLessThanOrEqual(221)
        expect(summary.endsWith('…')).toBe(true)
    })
})
