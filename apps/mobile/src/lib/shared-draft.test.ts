import { describe, expect, it } from 'bun:test'

import type { ComposeDraft } from './compose-draft'
import {
    contentFromDraft,
    draftForCreation,
    draftFromContent,
    EMPTY_BASE,
    parseBase,
    resolveDrafts,
    sameContent,
    type SharedDraft,
    type SharedDraftContent,
} from './shared-draft'

const nine = { year: 2027, month: 1, day: 7, hour: 9, minute: 0 }
const noon = { ...nine, hour: 12 }
const now = Date.UTC(2027, 0, 1)
const automatic = new Set(['x', 'yt'])

const draft: ComposeDraft = {
    title: 'Notes',
    showTitle: true,
    text: 'For everyone',
    channelIds: ['x', 'yt', 'hand'],
    versions: {
        x: { text: 'For X', thread: ['And more'] },
        yt: { text: null, thread: [], fields: { '/title': 'A film' } },
    },
    tagIds: ['t'],
    mode: 'later',
    civil: nine,
    plans: { yt: { civil: noon }, x: { delivery: 'manual' } },
    byHand: false,
    media: [
        { uri: 'file:///sent.jpg', fileName: 'sent.jpg', accessibilityText: 'A boat' },
        { uri: 'file:///here.jpg', fileName: 'here.jpg' },
    ],
    libraryMedia: [{ assetId: 'lib', fileName: 'lib.jpg' }],
    mediaOrder: ['library:lib', 'picked:file:///sent.jpg', 'picked:file:///here.jpg'],
}
const write = (value: ComposeDraft, targetIds?: ReadonlyMap<string, string>) =>
    contentFromDraft(value, {
        civil: noon,
        automatic,
        assetOf: uri => (uri.endsWith('sent.jpg') ? 'sent' : undefined),
        ...(targetIds === undefined ? {} : { targetIds }),
    })
const read = (content: SharedDraftContent, at = now) =>
    draftFromContent(content, { timeZone: 'UTC', now: at, automatic })

describe('the draft as the server keeps it', () => {
    it('says what each channel does, in the terms of Studio', () => {
        const content = write(draft, new Map([['x', 'studio-x']]))
        expect(content.sourceMedia).toEqual([
            { assetId: 'lib' },
            { assetId: 'sent', accessibilityText: 'A boat' },
        ])
        expect(content.publicationTargets).toEqual([
            {
                id: 'studio-x',
                channelId: 'x',
                content: 'For X',
                deliveryMode: 'manual',
                scheduledAt: '2027-01-07T09:00',
                thread: [{ text: 'And more' }],
            },
            {
                id: 'phone-yt',
                channelId: 'yt',
                content: '',
                deliveryMode: 'automatic',
                scheduledAt: '2027-01-07T12:00',
                fields: { '/title': 'A film' },
            },
            {
                id: 'phone-hand',
                channelId: 'hand',
                content: '',
                deliveryMode: 'manual',
                scheduledAt: '2027-01-07T09:00',
            },
        ])
        expect(content.customizedContentTargetIds).toEqual(['studio-x'])
        expect(content.customizedTargetIds).toEqual(['studio-x', 'phone-yt'])
    })

    it('comes back the same, pictures included once they are sent', () => {
        const content = write(draft)
        const back = read(content)
        expect(back).toMatchObject({
            title: 'Notes',
            text: 'For everyone',
            channelIds: draft.channelIds,
            versions: draft.versions,
            plans: draft.plans,
            mode: 'later',
            civil: nine,
            byHand: false,
        })
        expect(back.libraryMedia?.map(({ assetId }) => assetId)).toEqual(['lib', 'sent'])
        expect(sameContent(write(back), content)).toBe(true)
    })

    it('never opens on a time that has passed, nor schedules a post meant for now', () => {
        const late = Date.UTC(2027, 1, 1)
        expect(read(write(draft), late)).toMatchObject({
            mode: 'now',
            civil: null,
            plans: {
                x: { delivery: 'manual' },
            },
        })
        expect(read(write({ ...draft, mode: 'now' })).mode).toBe('now')
        // The date a schedule would open on moves by itself and is nobody's change.
        const atOnce = { ...draft, mode: 'now' as const, civil: null, plans: {} }
        expect(
            sameContent(write(atOnce), {
                ...write(atOnce),
                defaultScheduledAt: '2027-03-01T08:00',
            })
        ).toBe(true)
    })
})

describe('which side goes on', () => {
    const content = write(draft)
    const other = write({ ...draft, text: 'Changed' })
    const agreed: SharedDraft = { id: 'd', revision: 3, content }
    const base = { draft: agreed, uploads: {} }
    const moved: SharedDraft = { id: 'd', revision: 4, content: other }
    const cases = [
        ['nothing anywhere', { local: null, base: EMPTY_BASE, remote: null }, 'local'],
        ['written in Studio only', { local: null, base: EMPTY_BASE, remote: agreed }, 'remote'],
        ['written here only', { local: content, base: EMPTY_BASE, remote: null }, 'local'],
        ['changed here', { local: other, base, remote: agreed }, 'local'],
        ['changed in Studio', { local: content, base, remote: moved }, 'remote'],
        [
            'changed on both',
            { local: write({ ...draft, text: 'Mine' }), base, remote: moved },
            'ask',
        ],
        ['changed the same way', { local: other, base, remote: moved }, 'local'],
        ['never compared', { local: content, base: EMPTY_BASE, remote: moved }, 'ask'],
        ['published in Studio', { local: content, base, remote: null }, 'gone'],
        ['published there, changed here', { local: other, base, remote: null }, 'local'],
        [
            'thrown away without a network',
            { local: null, base: { ...base, discarded: true }, remote: agreed },
            'discard',
        ],
        [
            'thrown away here, changed there since',
            { local: null, base: { ...base, discarded: true }, remote: moved },
            'remote',
        ],
    ] as const
    for (const [name, input, expected] of cases)
        it(`${name}: ${expected}`, () => {
            expect(resolveDrafts({ ...input, localOnly: false })).toBe(expected)
        })

    it('stops an old submission when a newer Studio draft arrives while saving', () => {
        const submitted = read(content)
        expect(resolveDrafts({ local: content, localOnly: false, base, remote: moved })).toBe(
            'remote'
        )
        const restored = read(moved.content)
        expect(() => draftForCreation(submitted, restored, moved, false)).toThrow()
        expect(draftForCreation(restored, restored, moved, false)).toEqual({
            expectedRevision: 4,
            expectedDraftId: 'd',
        })
        expect(draftForCreation(submitted, submitted, moved, true)).toBeUndefined()
    })

    it('keeps a picture that is only on this phone', () => {
        const input = { local: content, localOnly: true, base }
        expect(resolveDrafts({ ...input, remote: null })).toBe('local')
        expect(resolveDrafts({ ...input, remote: moved })).toBe('ask')
    })

    it('reads back what it remembered, and starts over from anything else', () => {
        const kept = { draft: agreed, uploads: { 'file:///a': 'a' } }
        expect(parseBase(JSON.stringify(kept))).toEqual(kept)
        for (const raw of [null, 'x', '3', '{"draft":{"id":1}}'])
            expect(parseBase(raw)).toEqual(EMPTY_BASE)
    })
})
