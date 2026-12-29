import { describe, expect, it } from 'bun:test'

import {
    composeDraftKey,
    composeSnapshot,
    createComposeDraftStore,
    draftChannels,
    credentialFingerprint,
    hasDiscardableInput,
    hasUnsavedComposeChanges,
    isEmptyComposeDraft,
    parseComposeDraft,
    type ComposeDraft,
    type ComposeDraftScope,
    type ComposeDraftTimers,
} from './compose-draft'
import type { CivilDateTime } from './dates'
import type { KeyValueStorage } from './storage'

const civil: CivilDateTime = { year: 2026, month: 12, day: 18, hour: 9, minute: 30 }

const scope: ComposeDraftScope = {
    serverUrl: 'https://postdot.example.com',
    accountLabel: 'avery.morgan@example.test',
    credentialFingerprint: credentialFingerprint('cookie-session-token'),
    projectId: 'project-1',
}

function draft(overrides: Partial<ComposeDraft> = {}): ComposeDraft {
    return {
        title: '',
        showTitle: false,
        text: 'Hello queue',
        channelIds: ['channel-1'],
        mode: 'now',
        civil: null,
        media: [],
        ...overrides,
    }
}

/** In-memory storage that records writes, so debounce counts are observable. */
function fakeStorage() {
    const values = new Map<string, string>()
    const writes: { key: string; value: string | null }[] = []
    const storage: KeyValueStorage = {
        async getItem(key) {
            return values.get(key) ?? null
        },
        async setItem(key, value) {
            writes.push({ key, value })
            values.set(key, value)
        },
        async removeItem(key) {
            writes.push({ key, value: null })
            values.delete(key)
        },
    }
    return { storage, values, writes }
}

/** Manual timers: callbacks run only when the test advances the clock. */
function fakeTimers() {
    let now = 0
    let sequence = 0
    const scheduled = new Map<number, { run: () => void; at: number }>()
    const timers: ComposeDraftTimers = {
        setTimeout: (run, delayMs) => {
            const handle = ++sequence
            scheduled.set(handle, { run, at: now + delayMs })
            return handle
        },
        clearTimeout: handle => {
            scheduled.delete(handle as number)
        },
    }
    function advance(ms: number) {
        now += ms
        for (const [handle, entry] of [...scheduled.entries()].sort((a, b) => a[1].at - b[1].at)) {
            if (entry.at > now) continue
            scheduled.delete(handle)
            entry.run()
        }
    }
    return { timers, advance, pendingCount: () => scheduled.size }
}

describe('composeDraftKey', () => {
    it('is stable for one account and project and differs across scopes', () => {
        expect(composeDraftKey(scope)).toBe(composeDraftKey({ ...scope }))
        expect(composeDraftKey(scope)).not.toBe(
            composeDraftKey({ ...scope, projectId: 'project-2' })
        )
        expect(composeDraftKey(scope)).not.toBe(
            composeDraftKey({ ...scope, accountLabel: 'someone.else@example.test' })
        )
        expect(composeDraftKey(scope)).not.toBe(
            composeDraftKey({ ...scope, serverUrl: 'https://other.example.com' })
        )
    })

    it('never carries credential material in the key', () => {
        const secret = 'super-secret-token-value'
        const key = composeDraftKey({
            serverUrl: 'https://postdot.example.com',
            accountLabel: 'Personal API key',
            credentialFingerprint: credentialFingerprint(secret),
            projectId: 'project-1',
        })
        expect(key).not.toContain(secret)
        // The generic API-key label alone would collide across accounts; the
        // fingerprint keeps two keys apart.
        const other = composeDraftKey({
            serverUrl: 'https://postdot.example.com',
            accountLabel: 'Personal API key',
            credentialFingerprint: credentialFingerprint('a-different-secret'),
            projectId: 'project-1',
        })
        expect(key).not.toBe(other)
    })
})

describe('compose draft store roundtrip', () => {
    it('keeps restored channel text and plans when autosave runs before the catalog arrives', async () => {
        const store = createComposeDraftStore(fakeStorage().storage)
        const versions = { news: { text: 'Channel only', thread: ['Reply'] } }
        const plans = { news: { civil } }
        const pending = ['news']
        await store.save(scope, draft({ text: '', channelIds: pending, versions, plans }))
        store.saveDebounced(
            scope,
            draft({
                text: '',
                ...draftChannels(new Set(), pending, versions, plans),
            })
        )
        await store.flush()
        expect(await store.load(scope)).toMatchObject({ channelIds: pending, versions, plans })
        expect(draftChannels(new Set(), null, versions, plans).versions).toEqual({})
    })

    it('saves and loads text, channels, schedule and media references', async () => {
        const { storage } = fakeStorage()
        const store = createComposeDraftStore(storage)
        await store.save(
            scope,
            draft({
                title: 'Notes',
                showTitle: true,
                text: 'A long post with several lines.',
                channelIds: ['channel-1', 'channel-2'],
                mode: 'later',
                civil,
                media: [
                    { uri: 'file:///photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg' },
                    {
                        uri: 'file:///clip.mp4',
                        fileName: 'clip.mp4',
                        mimeType: 'video/mp4',
                        mediaType: 'video',
                        size: 42,
                    },
                ],
            })
        )
        const loaded = await store.load(scope)
        expect(loaded).toMatchObject({
            title: 'Notes',
            showTitle: true,
            text: 'A long post with several lines.',
            channelIds: ['channel-1', 'channel-2'],
            mode: 'later',
            civil,
        })
        expect(loaded?.media).toEqual([
            { uri: 'file:///photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg' },
            {
                uri: 'file:///clip.mp4',
                fileName: 'clip.mp4',
                mimeType: 'video/mp4',
                mediaType: 'video',
                size: 42,
            },
        ])
    })

    it('loads nothing for another project or account', async () => {
        const { storage } = fakeStorage()
        const store = createComposeDraftStore(storage)
        await store.save(scope, draft())
        expect(await store.load({ ...scope, projectId: 'project-2' })).toBeNull()
        expect(await store.load({ ...scope, accountLabel: 'other@example.test' })).toBeNull()
    })

    it('removes the stored draft when the content is emptied', async () => {
        const { storage, values } = fakeStorage()
        const store = createComposeDraftStore(storage)
        await store.save(scope, draft())
        expect(values.size).toBe(1)
        await store.save(scope, draft({ text: '   ', title: '', media: [] }))
        expect(values.size).toBe(0)
        expect(await store.load(scope)).toBeNull()
    })

    it('clears on demand after a post is saved or discarded', async () => {
        const { storage } = fakeStorage()
        const store = createComposeDraftStore(storage)
        await store.save(scope, draft())
        await store.clear(scope)
        expect(await store.load(scope)).toBeNull()
    })
})

describe('compose draft debounce', () => {
    it('coalesces rapid saves into one write of the latest draft', async () => {
        const { storage, writes } = fakeStorage()
        const clock = fakeTimers()
        const store = createComposeDraftStore(storage, { debounceMs: 400, timers: clock.timers })
        store.saveDebounced(scope, draft({ text: 'first' }))
        clock.advance(100)
        store.saveDebounced(scope, draft({ text: 'second' }))
        clock.advance(100)
        store.saveDebounced(scope, draft({ text: 'third' }))
        expect(writes).toEqual([])
        clock.advance(399)
        expect(writes).toEqual([])
        clock.advance(1)
        expect(writes.length).toBe(1)
        expect(await store.load(scope)).toMatchObject({ text: 'third' })
    })

    it('flush writes the pending draft now and cancels the timer', async () => {
        const { storage, writes } = fakeStorage()
        const clock = fakeTimers()
        const store = createComposeDraftStore(storage, { debounceMs: 400, timers: clock.timers })
        store.saveDebounced(scope, draft({ text: 'typed just now' }))
        expect(store.hasPending()).toBe(true)
        await store.flush()
        expect(store.hasPending()).toBe(false)
        expect(writes.length).toBe(1)
        clock.advance(10_000)
        expect(writes.length).toBe(1)
        expect(await store.load(scope)).toMatchObject({ text: 'typed just now' })
    })

    it('clear cancels a pending write so a discarded draft stays gone', async () => {
        const { storage } = fakeStorage()
        const clock = fakeTimers()
        const store = createComposeDraftStore(storage, { debounceMs: 400, timers: clock.timers })
        await store.save(scope, draft({ text: 'kept' }))
        store.saveDebounced(scope, draft({ text: 'edited' }))
        await store.clear(scope)
        clock.advance(10_000)
        expect(await store.load(scope)).toBeNull()
    })
})

describe('parseComposeDraft', () => {
    it('reads corrupt storage as no draft', () => {
        expect(parseComposeDraft('not json')).toBeNull()
        expect(parseComposeDraft('[1,2]')).toBeNull()
        expect(parseComposeDraft('{"text": 3}')).toBeNull()
    })

    it('drops malformed channels, media and schedule instead of trusting them', () => {
        const parsed = parseComposeDraft(
            JSON.stringify({
                text: 'still here',
                channelIds: ['ok', 7, null],
                mode: 'later',
                civil: { year: 2026, month: 13, day: 40, hour: 99, minute: 61 },
                media: [{ uri: 'file:///a.jpg', fileName: 'a.jpg' }, { uri: 5 }, 'junk'],
            })
        )
        expect(parsed?.text).toBe('still here')
        expect(parsed?.channelIds).toEqual(['ok'])
        expect(parsed?.mode).toBe('now')
        expect(parsed?.media).toEqual([{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: null }])
    })

    it('treats a draft with only channels and a schedule as empty', () => {
        expect(
            parseComposeDraft(
                JSON.stringify({ text: ' ', channelIds: ['c1'], mode: 'later', civil })
            )
        ).toBeNull()
    })

    it('opens an older draft without fields, alt text or mediaOrder, and round-trips new fields', () => {
        const legacy = parseComposeDraft(
            JSON.stringify({
                title: 'Old',
                showTitle: true,
                text: 'Legacy body',
                channelIds: ['c1'],
                versions: { c1: { text: 'Own text', thread: ['Reply'] } },
                mode: 'now',
                civil: null,
                media: [{ uri: 'file:///old.jpg', fileName: 'old.jpg', mimeType: 'image/jpeg' }],
                libraryMedia: [{ assetId: 'lib-1', fileName: 'lib.jpg' }],
            })
        )
        expect(legacy).not.toBeNull()
        expect(legacy?.versions).toEqual({ c1: { text: 'Own text', thread: ['Reply'] } })
        expect(legacy?.mediaOrder).toBeUndefined()

        const modern = parseComposeDraft(
            JSON.stringify({
                title: '',
                showTitle: false,
                text: 'With options',
                channelIds: ['c1'],
                versions: {
                    c1: {
                        text: null,
                        thread: [],
                        fields: {
                            '/visibility': 'unlisted',
                            '/poll': { options: ['A', 'B'], expiresIn: 86400 },
                        },
                    },
                },
                mode: 'now',
                civil: null,
                media: [
                    {
                        uri: 'file:///a.jpg',
                        fileName: 'a.jpg',
                        mimeType: 'image/jpeg',
                        accessibilityText: 'Harbor view',
                    },
                ],
                libraryMedia: [
                    { assetId: 'lib-1', fileName: 'lib.jpg', accessibilityText: 'Bridge' },
                ],
                mediaOrder: ['library:lib-1', 'picked:file:///a.jpg'],
            })
        )
        expect(modern?.versions?.c1?.fields).toEqual({
            '/visibility': 'unlisted',
            '/poll': { options: ['A', 'B'], expiresIn: 86400 },
        })
        expect(modern?.media[0]?.accessibilityText).toBe('Harbor view')
        expect(modern?.libraryMedia?.[0]?.accessibilityText).toBe('Bridge')
        expect(modern?.mediaOrder).toEqual(['library:lib-1', 'picked:file:///a.jpg'])
    })
})

describe('isEmptyComposeDraft', () => {
    it('needs text, a title or media to count as content', () => {
        expect(isEmptyComposeDraft(draft({ text: ' x ' }))).toBe(false)
        expect(isEmptyComposeDraft(draft({ text: '', title: 'T' }))).toBe(false)
        expect(
            isEmptyComposeDraft(
                draft({
                    text: '',
                    media: [{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: null }],
                })
            )
        ).toBe(false)
        expect(
            isEmptyComposeDraft(
                draft({ text: '  ', title: '', channelIds: ['c'], mode: 'later', civil })
            )
        ).toBe(true)
    })
})

describe('hasUnsavedComposeChanges', () => {
    const initial = composeSnapshot({
        title: '',
        text: '',
        media: [],
        channelIds: ['a', 'b'],
        mode: 'now',
        civil,
    })

    it('is false when nothing moved, including channel order and whitespace', () => {
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({
                    title: ' ',
                    text: '  ',
                    media: [],
                    channelIds: new Set(['b', 'a']),
                    mode: 'now',
                    civil: { ...civil },
                }),
                initial
            )
        ).toBe(false)
    })

    it('ignores the seeded civil value while publishing now', () => {
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({
                    title: '',
                    text: '',
                    media: [],
                    channelIds: ['a', 'b'],
                    mode: 'now',
                    civil: { ...civil, hour: 15, minute: 45 },
                }),
                initial
            )
        ).toBe(false)
    })

    it('catches typed text, a title, media, channels and schedule edits', () => {
        const base = {
            title: '',
            text: '',
            media: [],
            channelIds: ['a', 'b'] as readonly string[],
            mode: 'now' as const,
            civil,
        }
        expect(hasUnsavedComposeChanges(composeSnapshot({ ...base, text: 'hi' }), initial)).toBe(
            true
        )
        expect(hasUnsavedComposeChanges(composeSnapshot({ ...base, title: 'T' }), initial)).toBe(
            true
        )
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({
                    ...base,
                    media: [{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: null }],
                }),
                initial
            )
        ).toBe(true)
        expect(
            hasUnsavedComposeChanges(composeSnapshot({ ...base, channelIds: ['a'] }), initial)
        ).toBe(true)
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({ ...base, mode: 'later', civil: { ...civil, hour: 10 } }),
                initial
            )
        ).toBe(true)
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({
                    ...base,
                    versions: {
                        a: { text: null, thread: [], fields: { '/visibility': 'private' } },
                    },
                }),
                initial
            )
        ).toBe(true)
        const withMediaInitial = composeSnapshot({
            ...base,
            media: [{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: null }],
            libraryMedia: [{ assetId: 'lib-1', fileName: 'b.jpg' }],
            mediaOrder: ['picked:file:///a.jpg', 'library:lib-1'],
        })
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({
                    ...base,
                    media: [
                        {
                            uri: 'file:///a.jpg',
                            fileName: 'a.jpg',
                            mimeType: null,
                            accessibilityText: 'A boat',
                        },
                    ],
                    libraryMedia: [{ assetId: 'lib-1', fileName: 'b.jpg' }],
                    mediaOrder: ['picked:file:///a.jpg', 'library:lib-1'],
                }),
                withMediaInitial
            )
        ).toBe(true)
        expect(
            hasUnsavedComposeChanges(
                composeSnapshot({
                    ...base,
                    media: [{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: null }],
                    libraryMedia: [{ assetId: 'lib-1', fileName: 'b.jpg' }],
                    mediaOrder: ['library:lib-1', 'picked:file:///a.jpg'],
                }),
                withMediaInitial
            )
        ).toBe(true)
    })
})

describe('hasDiscardableInput', () => {
    it('asks only past a few characters of typed input', () => {
        expect(hasDiscardableInput('')).toBe(false)
        expect(hasDiscardableInput('   ')).toBe(false)
        expect(hasDiscardableInput('abc')).toBe(false)
        expect(hasDiscardableInput('abcd')).toBe(true)
        expect(hasDiscardableInput('  https://example.com/post  ')).toBe(true)
    })
})
