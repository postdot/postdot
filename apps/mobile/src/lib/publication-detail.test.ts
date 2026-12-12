import { describe, expect, it } from 'bun:test'

import type { PublicationEditorState } from '@postdot/client'

import {
    channelMediaAssetIds,
    channelVersionText,
    platformLabel,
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

describe('channelVersionText', () => {
    it('reads the bound draft body and headline while editable', () => {
        const value = editor({
            draftContent: { body: 'Channel version', headline: 'Hello' },
        })
        expect(channelVersionText(value)).toEqual({ headline: 'Hello', body: 'Channel version' })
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
        expect(channelVersionText(value)).toEqual({ headline: 'Only headline', body: '' })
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
    it('falls back to the chosen content media, then the post source media', () => {
        const bound = editor({
            bindings: [],
            draftContent: { media: [{ assetId: 'content-1' }] },
            sourceMedia: ['source-1'],
        })
        expect(channelMediaAssetIds(bound)).toEqual(['content-1'])
        const sourceOnly = editor({
            bindings: [],
            draftContent: {},
            sourceMedia: ['source-1', 'source-2'],
        })
        expect(channelMediaAssetIds(sourceOnly)).toEqual(['source-1', 'source-2'])
    })
})

describe('platformLabel', () => {
    it('names built-in platforms and leaves hand-set channels unlabelled', () => {
        expect(platformLabel('mastodon')).toBe('Mastodon')
        expect(platformLabel('devto')).toBe('DEV.to')
        expect(platformLabel('manual-message')).toBeNull()
    })
})

describe('publicationActionFlags', () => {
    const now = 1_000
    it('offers mark published for manual scheduled work, confirming only future posts', () => {
        const future = publicationActionFlags(
            { state: 'scheduled', deliveryMode: 'manual', scheduledAt: now + 60_000 },
            true,
            now
        )
        expect(future.canMarkPublished).toBe(true)
        expect(future.needsMarkConfirm).toBe(true)
        const due = publicationActionFlags(
            { state: 'scheduled', deliveryMode: 'manual', scheduledAt: now - 60_000 },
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
            { state: 'published', deliveryMode: 'manual', scheduledAt: null },
            true,
            now
        )
        expect(undone.canUndoPublish).toBe(true)
        expect(undone.canMarkPublished).toBe(false)
        expect(undone.canCancel).toBe(false)
        const automatic = publicationActionFlags(
            { state: 'published', deliveryMode: 'automatic', scheduledAt: null },
            true,
            now
        )
        expect(automatic.canUndoPublish).toBe(false)
        const failed = publicationActionFlags(
            { state: 'failed', deliveryMode: 'automatic', scheduledAt: null },
            false,
            now
        )
        expect(failed.canRetry).toBe(true)
        expect(failed.canCopyText).toBe(false)
        const failedManual = publicationActionFlags(
            { state: 'failed', deliveryMode: 'manual', scheduledAt: null },
            true,
            now
        )
        expect(failedManual.canRetry).toBe(false)
    })
    it('offers no lifecycle action for drafts or cancelled work', () => {
        for (const state of ['draft', 'cancelled'] as const) {
            const flags = publicationActionFlags(
                { state, deliveryMode: 'manual', scheduledAt: null },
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
