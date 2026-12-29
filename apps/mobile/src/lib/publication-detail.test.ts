import { describe, expect, it } from 'bun:test'

import type { PublicationEditorState } from '@postdot/client'

import {
    channelMediaAssetIds,
    channelTextBlocks,
    channelVersionText,
    commentThreadState,
    editorDraftRevision,
    platformLabel,
    platformMark,
    publicationActionFlags,
} from './publication-detail'

function editor(overrides: {
    readonly state?: PublicationEditorState['publication']['state']
    readonly draftContent?: Readonly<Record<string, unknown>>
    readonly targetContent?: Readonly<Record<string, unknown>> | null
    readonly bindings?: readonly Record<string, unknown>[]
    readonly sourceMedia?: readonly string[]
}): PublicationEditorState {
    return {
        publication: {
            id: 'pub-1',
            state: overrides.state ?? 'scheduled',
            deliveryMode: 'manual',
            scheduledAt: 100,
            publishedAt: null,
            externalUrl: null,
            errorMessage: null,
        },
        post: {
            title: 'Launch',
            sourceContent: {
                body: { text: 'Source text', format: 'plain_text' },
                media: (overrides.sourceMedia ?? []).map(assetId => ({ assetId })),
            },
        },
        channel: { id: 'channel-1', name: 'Blog', profileId: 'mastodon' },
        profile: {
            profile: {
                fieldBindings: overrides.bindings ?? [
                    { id: 'body', semantic: 'primary_text', path: '/body' },
                    { id: 'headline', semantic: 'headline', path: '/headline' },
                    {
                        id: 'media',
                        semantic: 'ordered_media',
                        path: '/media',
                        item: { assetIdPath: '/assetId' },
                    },
                ],
            },
        },
        draft: { content: overrides.draftContent ?? {} },
        selectedTarget:
            overrides.targetContent === undefined || overrides.targetContent === null
                ? null
                : { content: overrides.targetContent },
    }
}

describe('editorDraftRevision', () => {
    it('reads the revision the payload carries and ignores anything else', () => {
        const withRevision = editor({ draftContent: { body: 'Text' } }) as unknown as {
            draft: { content: Readonly<Record<string, unknown>> }
        }
        withRevision.draft = { content: { body: 'Text' }, revision: 7 } as never
        expect(editorDraftRevision(withRevision as never)).toBe(7)
        expect(editorDraftRevision(editor({ draftContent: {} }))).toBeUndefined()
        expect(editorDraftRevision(null)).toBeUndefined()
    })
})

describe('channelVersionText', () => {
    it('reads the bound draft body and headline while editable', () => {
        const value = editor({
            draftContent: { body: 'Channel version', headline: 'Hello' },
        })
        expect(channelVersionText(value)).toMatchObject({
            headline: 'Hello',
            body: 'Channel version',
        })
    })
    it('reads the selected target once locked, never a later draft', () => {
        const value = editor({
            state: 'published',
            draftContent: { body: 'Later draft' },
            targetContent: { body: 'Posted text' },
        })
        expect(channelVersionText(value).body).toBe('Posted text')
    })
    it('follows a nested primary_text binding', () => {
        const value = editor({
            bindings: [{ id: 'article', semantic: 'primary_text', path: '/article/body' }],
            draftContent: { article: { body: 'Article body' }, body: 'Wrong field' },
        })
        expect(channelVersionText(value).body).toBe('Article body')
    })
    it('stays blank when the profile binds no primary text', () => {
        const value = editor({
            bindings: [{ id: 'headline', semantic: 'headline', path: '/headline' }],
            draftContent: { body: 'Source shaped', headline: 'Only headline' },
        })
        expect(channelVersionText(value)).toMatchObject({ headline: 'Only headline', body: '' })
    })
})

describe('channelTextBlocks', () => {
    it('copies the headline and the body as separate blocks, headline first', () => {
        expect(
            channelTextBlocks({ headline: 'Hello', body: 'Channel version', thread: [] })
        ).toEqual([
            { kind: 'headline', text: 'Hello' },
            { kind: 'body', text: 'Channel version' },
        ])
    })
    it('offers the headline alone when the channel binds no body', () => {
        expect(channelTextBlocks({ headline: 'Only headline', body: '', thread: [] })).toEqual([
            { kind: 'headline', text: 'Only headline' },
        ])
    })
    it('drops blank blocks and trims what it keeps, never offering an empty copy', () => {
        expect(channelTextBlocks({ headline: '   ', body: ' Body text ', thread: [] })).toEqual([
            { kind: 'body', text: 'Body text' },
        ])
        expect(channelTextBlocks({ headline: '', body: '', thread: [] })).toEqual([])
    })
})

describe('channelMediaAssetIds', () => {
    it('reads ordered media through the binding item path, deduplicated', () => {
        const value = editor({
            draftContent: {
                body: 'Text',
                media: [{ assetId: 'a-1' }, { assetId: 'a-2' }, { assetId: 'a-1' }],
            },
            sourceMedia: ['source-1'],
        })
        expect(channelMediaAssetIds(value)).toEqual(['a-1', 'a-2'])
    })
    it("reads each thread reply's own media after the first message's", () => {
        const value = editor({
            draftContent: {
                body: 'First',
                media: [{ assetId: 'a-1' }],
                thread: [
                    { text: 'Second', media: [{ assetId: 'a-2' }, { assetId: 'a-3' }] },
                    { text: 'Third' },
                    { text: 'Fourth', media: [{ assetId: 'a-1' }, { assetId: 'a-4' }] },
                    'not a reply',
                    { media: [{ assetId: 'a-5' }] },
                ],
            },
        })
        expect(channelMediaAssetIds(value)).toEqual(['a-1', 'a-2', 'a-3', 'a-4'])
    })
    it('shows no media when the channel binds none, never the post source media', () => {
        const unbound = editor({
            bindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
            draftContent: { body: 'Text', media: [{ assetId: 'content-1' }] },
            sourceMedia: ['source-1', 'source-2'],
        })
        expect(channelMediaAssetIds(unbound)).toEqual([])
        const boundEmpty = editor({
            draftContent: { body: 'Text', media: [] },
            sourceMedia: ['source-1'],
        })
        expect(channelMediaAssetIds(boundEmpty)).toEqual([])
    })
})

describe('platformLabel', () => {
    it('names built-in platforms and leaves hand-set channels unlabelled', () => {
        expect(platformLabel('mastodon')).toBe('Mastodon')
        expect(platformLabel('devto')).toBe('DEV.to')
        expect(platformLabel('manual-message')).toBeNull()
    })
})

describe('platformMark', () => {
    it('gives a label and initial for a platform profile', () => {
        expect(platformMark('mastodon')).toEqual({ label: 'Mastodon', initial: 'M' })
        expect(platformMark('x')).toEqual({ label: 'X', initial: 'X' })
    })
    it('returns null when the channel follows no platform', () => {
        expect(platformMark('manual-message')).toBeNull()
        expect(platformMark('custom')).toBeNull()
    })
})

describe('publicationActionFlags', () => {
    const now = 1_000
    it('offers mark published for manual scheduled work, confirming only future posts', () => {
        const future = publicationActionFlags(
            {
                state: 'scheduled',
                deliveryMode: 'manual',
                scheduledAt: now + 60_000,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(future.canMarkPublished).toBe(true)
        expect(future.needsMarkConfirm).toBe(true)
        const due = publicationActionFlags(
            {
                state: 'scheduled',
                deliveryMode: 'manual',
                scheduledAt: now - 60_000,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(due.canMarkPublished).toBe(true)
        expect(due.needsMarkConfirm).toBe(false)
        expect(due.canReschedule).toBe(true)
        expect(due.canCancel).toBe(true)
    })
    it('offers undo only for manually published work and retry only for failed automatic work', () => {
        const undone = publicationActionFlags(
            {
                state: 'published',
                deliveryMode: 'manual',
                scheduledAt: null,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(undone.canUndoPublish).toBe(true)
        expect(undone.canMarkPublished).toBe(false)
        expect(undone.canCancel).toBe(false)
        const automatic = publicationActionFlags(
            {
                state: 'published',
                deliveryMode: 'automatic',
                scheduledAt: null,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(automatic.canUndoPublish).toBe(false)
        const failed = publicationActionFlags(
            {
                state: 'failed',
                deliveryMode: 'automatic',
                scheduledAt: null,
                reviewState: 'compatible',
            },
            false,
            now
        )
        expect(failed.canRetry).toBe(true)
        expect(failed.canCopyText).toBe(false)
        const failedManual = publicationActionFlags(
            {
                state: 'failed',
                deliveryMode: 'manual',
                scheduledAt: null,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(failedManual.canRetry).toBe(false)
    })
    it('withholds mark published while review is required', () => {
        const gated = publicationActionFlags(
            {
                state: 'scheduled',
                deliveryMode: 'manual',
                scheduledAt: now + 60_000,
                reviewState: 'review_required',
            },
            true,
            now
        )
        expect(gated.canMarkPublished).toBe(false)
        expect(gated.needsMarkConfirm).toBe(false)
        expect(gated.needsReview).toBe(true)
        expect(gated.canReschedule).toBe(true)
        expect(gated.canCancel).toBe(true)
        const compatible = publicationActionFlags(
            {
                state: 'scheduled',
                deliveryMode: 'manual',
                scheduledAt: now + 60_000,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(compatible.needsReview).toBe(false)
        expect(compatible.canMarkPublished).toBe(true)
    })
    it('offers confirm and cancel for planned work, never mark published', () => {
        const flags = publicationActionFlags(
            {
                state: 'planned',
                deliveryMode: 'manual',
                scheduledAt: now + 60_000,
                reviewState: 'compatible',
            },
            true,
            now
        )
        expect(flags.canConfirmPlanned).toBe(true)
        expect(flags.canCancel).toBe(true)
        expect(flags.canMarkPublished).toBe(false)
        expect(flags.canReschedule).toBe(false)
        expect(flags.canUndoPublish).toBe(false)
    })
    it('offers no lifecycle action for drafts or cancelled work', () => {
        for (const state of ['draft', 'cancelled'] as const) {
            const flags = publicationActionFlags(
                { state, deliveryMode: 'manual', scheduledAt: null, reviewState: 'compatible' },
                true,
                now
            )
            expect(flags.canMarkPublished).toBe(false)
            expect(flags.canUndoPublish).toBe(false)
            expect(flags.canRetry).toBe(false)
            expect(flags.canReschedule).toBe(false)
            expect(flags.canCancel).toBe(false)
        }
    })
})

it('offers a retry instead of an empty or hidden thread when comments failed to load', () => {
    const failed = { data: undefined, error: new Error('offline') }
    expect(commentThreadState(3, failed)).toBe('retry')
    expect(commentThreadState(1, failed)).toBe('retry')
    expect(commentThreadState(3, { data: [], error: null })).toBe('empty')
    expect(commentThreadState(1, { data: [], error: null })).toBe('hidden')
    expect(commentThreadState(1, { ...failed, data: [{}] })).toBe('comments')
})
