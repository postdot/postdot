import { describe, expect, it } from 'bun:test'

import {
    checkDay,
    fetchLatestRelease,
    isNewerVersion,
    parseStableVersion,
    readRelease,
    releasesEndpoint,
    summarizeReleaseBody,
    type ReleaseFetcher,
    type UpdateCheckStorage,
} from './update-notice'

function memoryStorage(): UpdateCheckStorage & { readonly values: Map<string, string> } {
    const values = new Map<string, string>()
    return {
        values,
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => {
            values.set(key, value)
        },
    }
}

const releaseBody = `## What changed

- Calm update notice in the top bar.
- \`postdot doctor\` explains a broken pairing.

Fixes are listed in the release notes. Check them before you upgrade.`

describe('update notice versions', () => {
    it('accepts only stable release versions', () => {
        expect(parseStableVersion('0.5.1')).toEqual({ major: 0, minor: 5, patch: 1 })
        expect(parseStableVersion(' 1.20.3 ')).toEqual({ major: 1, minor: 20, patch: 3 })
        expect(parseStableVersion('v0.5.1')).toBeNull()
        expect(parseStableVersion('0.5.1-alpha.2')).toBeNull()
        expect(parseStableVersion('0.5')).toBeNull()
        expect(parseStableVersion('')).toBeNull()
        expect(parseStableVersion(null)).toBeNull()
    })

    it('compares candidates numerically and ignores edge builds', () => {
        expect(isNewerVersion('0.5.1', '0.5.0')).toBe(true)
        expect(isNewerVersion('0.10.0', '0.9.9')).toBe(true)
        expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true)
        expect(isNewerVersion('0.5.0', '0.5.1')).toBe(false)
        expect(isNewerVersion('0.5.1', '0.5.1')).toBe(false)
        expect(isNewerVersion('0.5.1', '0.5.0-alpha.1')).toBe(false)
        expect(isNewerVersion('0.5.1', '')).toBe(false)
    })

    it('reads one calendar day from a timestamp', () => {
        expect(checkDay(Date.UTC(2026, 11, 9, 23, 59))).toBe('2026-12-09')
        expect(checkDay(Date.UTC(2026, 11, 10, 0, 1))).toBe('2026-12-10')
    })
})

describe('update notice release reading', () => {
    it('summarizes a release body in two plain sentences', () => {
        expect(summarizeReleaseBody(releaseBody)).toBe(
            'What changed Calm update notice in the top bar. postdot doctor explains a broken pairing.'
        )
        expect(summarizeReleaseBody('Only one sentence, with an — dash.')).toBe(
            'Only one sentence, with an - dash.'
        )
        expect(summarizeReleaseBody(null)).toBe('')
    })

    it('clips a long summary instead of overflowing the notice', () => {
        const long =
            `${'The first sentence keeps going well past a comfortable reading width '.repeat(2).trim()}. ` +
            `${'And the second sentence also runs long enough to be clipped '.repeat(2).trim()}.`
        const summary = summarizeReleaseBody(long)
        expect(summary.endsWith('…')).toBe(true)
        expect(summary.length).toBeLessThanOrEqual(221)
    })

    it('ignores prereleases, drafts and edge tags', () => {
        expect(
            readRelease({
                tag_name: 'v0.5.1',
                html_url: 'https://github.com/postdot/postdot/releases/tag/v0.5.1',
                body: 'Two fixes.',
                prerelease: false,
                draft: false,
            })
        ).toEqual({
            version: '0.5.1',
            notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.5.1',
            summary: 'Two fixes.',
        })
        expect(readRelease({ tag_name: 'v0.6.0', prerelease: true })).toBeNull()
        expect(readRelease({ tag_name: 'v0.6.0', draft: true })).toBeNull()
        expect(readRelease({ tag_name: '0.6.0-alpha.1' })).toBeNull()
        expect(readRelease({ tag_name: 'nightly' })).toBeNull()
        expect(readRelease({})).toBeNull()
        expect(readRelease(null)).toBeNull()
    })

    it('falls back to the release page when the answer carries no usable url', () => {
        expect(readRelease({ tag_name: '0.5.1', html_url: 'javascript:alert(1)' })).toEqual({
            version: '0.5.1',
            notesUrl: 'https://github.com/postdot/postdot/releases/tag/0.5.1',
            summary: '',
        })
    })
})

describe('update notice fetching', () => {
    it('asks GitHub once a day and reuses the answer within the day', async () => {
        const storage = memoryStorage()
        const requested: string[] = []
        const fetcher: ReleaseFetcher = async input => {
            requested.push(input)
            return Response.json({
                tag_name: 'v0.5.1',
                html_url: 'https://github.com/postdot/postdot/releases/tag/v0.5.1',
                body: 'A calmer top bar.',
                prerelease: false,
                draft: false,
            })
        }
        const first = await fetchLatestRelease({
            fetcher,
            storage,
            now: Date.UTC(2026, 11, 9, 9),
        })
        expect(first).toEqual({
            version: '0.5.1',
            notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.5.1',
            summary: 'A calmer top bar.',
        })
        expect(requested).toEqual([releasesEndpoint])
        expect(storage.values.get('postdot-update-check')).toContain('2026-12-09')

        const sameDay = await fetchLatestRelease({
            fetcher,
            storage,
            now: Date.UTC(2026, 11, 9, 20),
        })
        expect(sameDay).toEqual(first)
        expect(requested).toHaveLength(1)

        const nextDay = await fetchLatestRelease({
            fetcher,
            storage,
            now: Date.UTC(2026, 11, 10, 8),
        })
        expect(nextDay).toEqual(first)
        expect(requested).toHaveLength(2)
    })

    it('stays silent and uncached when the request fails', async () => {
        const storage = memoryStorage()
        const failing: ReleaseFetcher = async () => new Response('rate limited', { status: 403 })
        expect(await fetchLatestRelease({ fetcher: failing, storage, now: 1 })).toBeNull()
        expect(storage.values.size).toBe(0)

        const throwing: ReleaseFetcher = async () => {
            throw new Error('offline')
        }
        expect(await fetchLatestRelease({ fetcher: throwing, storage, now: 1 })).toBeNull()
        expect(storage.values.size).toBe(0)
    })

    it('keeps working when the browser refuses storage', async () => {
        const fetcher: ReleaseFetcher = async () =>
            Response.json({ tag_name: '0.5.1', html_url: null, body: null })
        expect(await fetchLatestRelease({ fetcher, storage: null, now: 1 })).toEqual({
            version: '0.5.1',
            notesUrl: 'https://github.com/postdot/postdot/releases/tag/0.5.1',
            summary: '',
        })
    })
})
