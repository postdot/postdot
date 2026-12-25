import { describe, expect, it } from 'bun:test'

import { MobileApiError } from './api'
import {
    buildCompositionPayload,
    draftFromPost,
    isCompositionConflict,
    isEditablePublicationState,
    projectEditedDraftContent,
    type PostEditPublication,
    type SourcePostLike,
} from './compose-edit'

const post: SourcePostLike = {
    id: 'post-1',
    title: 'Stored title',
    sourceRevision: 4,
    sourceContent: {
        headline: 'Launch',
        body: { text: 'Hello world', format: 'plain_text' },
        media: [{ assetId: 'asset-1', accessibilityText: 'A ferry' }],
    },
}

function publication(overrides: Partial<PostEditPublication> = {}): PostEditPublication {
    return {
        id: 'pub-1',
        channelId: 'chan-1',
        state: 'scheduled',
        scheduledAt: 1000,
        draftRevision: 7,
        content: {
            text: 'Hello world',
            media: [{ assetId: 'asset-1', accessibilityText: 'A ferry' }],
        },
        ...overrides,
    }
}

describe('isEditablePublicationState', () => {
    it('opens drafts, scheduled and planned posts only', () => {
        expect(isEditablePublicationState('draft')).toBe(true)
        expect(isEditablePublicationState('scheduled')).toBe(true)
        expect(isEditablePublicationState('planned')).toBe(true)
        expect(isEditablePublicationState('published')).toBe(false)
        expect(isEditablePublicationState('failed')).toBe(false)
        expect(isEditablePublicationState('cancelled')).toBe(false)
    })
})

describe('projectEditedDraftContent', () => {
    const edited = {
        oldText: 'Hello world',
        newText: 'Edited text',
        oldHeadline: 'Launch',
        newHeadline: 'Launch v2',
        media: [{ assetId: 'asset-1' }],
    }

    it('rewrites the field holding the old text and preserves accessibility text', () => {
        expect(
            projectEditedDraftContent(
                {
                    text: 'Hello world',
                    media: [{ assetId: 'asset-1', accessibilityText: 'A ferry' }],
                },
                edited
            )
        ).toEqual({
            text: 'Edited text',
            media: [{ assetId: 'asset-1', accessibilityText: 'A ferry' }],
        })
    })

    it('rewrites a differently named text field and a body-shaped text', () => {
        expect(projectEditedDraftContent({ commentary: 'Hello world', media: [] }, edited)).toEqual(
            { commentary: 'Edited text', media: [{ assetId: 'asset-1' }] }
        )
        expect(
            projectEditedDraftContent(
                { headline: 'Launch', body: { text: 'Hello world', format: 'plain_text' } },
                edited
            )
        ).toEqual({
            headline: 'Launch v2',
            body: { text: 'Edited text', format: 'plain_text' },
        })
    })

    it('leaves a customized override text alone but still syncs media', () => {
        expect(projectEditedDraftContent({ text: 'Channel words', media: [] }, edited)).toEqual({
            text: 'Channel words',
            media: [{ assetId: 'asset-1' }],
        })
    })

    it('returns null when the shape carries neither old text nor media', () => {
        expect(projectEditedDraftContent({ text: 'Channel words' }, edited)).toBeNull()
        expect(projectEditedDraftContent({ thread: [{ text: 'Hello world' }] }, edited)).toBeNull()
    })

    it('updates edited alt text, clears emptied alt text and omits it when profile disallows it', () => {
        expect(
            projectEditedDraftContent(
                {
                    text: 'Hello world',
                    media: [{ assetId: 'asset-1', accessibilityText: 'Old alt' }],
                },
                {
                    ...edited,
                    media: [{ assetId: 'asset-1', accessibilityText: 'New alt' }],
                }
            )
        ).toEqual({
            text: 'Edited text',
            media: [{ assetId: 'asset-1', accessibilityText: 'New alt' }],
        })

        expect(
            projectEditedDraftContent(
                {
                    text: 'Hello world',
                    media: [{ assetId: 'asset-1', accessibilityText: 'Old alt' }],
                },
                {
                    ...edited,
                    media: [{ assetId: 'asset-1', accessibilityText: '' }],
                }
            )
        ).toEqual({
            text: 'Edited text',
            media: [{ assetId: 'asset-1' }],
        })

        expect(
            projectEditedDraftContent(
                {
                    text: 'Hello world',
                    media: [{ assetId: 'asset-1' }],
                },
                {
                    ...edited,
                    media: [{ assetId: 'asset-1', accessibilityText: 'Ignored on video-only' }],
                    profile: {
                        fieldBindings: [
                            {
                                id: 'media',
                                semantic: 'ordered_media',
                                path: '/media',
                                item: { assetIdPath: '/assetId' },
                            },
                        ],
                    },
                }
            )
        ).toEqual({
            text: 'Edited text',
            media: [{ assetId: 'asset-1' }],
        })
    })
})

describe('draftFromPost', () => {
    it('prefills title, text, media, channels and time from the server post', () => {
        const prefill = draftFromPost(post, [
            publication(),
            publication({
                id: 'pub-2',
                channelId: 'chan-2',
                state: 'published',
                scheduledAt: null,
            }),
            publication({ id: 'pub-3', channelId: 'chan-3', state: 'draft', scheduledAt: null }),
        ])
        expect(prefill.title).toBe('Launch')
        expect(prefill.showTitle).toBe(true)
        expect(prefill.text).toBe('Hello world')
        expect(prefill.media).toEqual([{ assetId: 'asset-1', accessibilityText: 'A ferry' }])
        expect(prefill.channelIds).toEqual(['chan-1', 'chan-3'])
        expect(prefill.scheduledAt).toBe(1000)
    })

    it('falls back to the stored title and an unscheduled draft', () => {
        const prefill = draftFromPost({ ...post, sourceContent: { media: [] } }, [
            publication({ state: 'draft', scheduledAt: null }),
        ])
        expect(prefill.title).toBe('Stored title')
        expect(prefill.text).toBe('')
        expect(prefill.scheduledAt).toBeNull()
    })
})

describe('buildCompositionPayload', () => {
    it('saves the edited source and aligns standard drafts to it', () => {
        const payload = buildCompositionPayload({
            post,
            publications: [publication()],
            title: 'Launch',
            text: 'Edited text',
            format: 'plain_text',
            media: [{ assetId: 'asset-1' }],
            gif: null,
            newTimeOf: () => null,
        })
        expect(payload.expectedSourceRevision).toBe(4)
        expect(payload.sourceContent).toEqual({
            headline: 'Launch',
            body: { text: 'Edited text', format: 'plain_text' },
            media: [{ assetId: 'asset-1' }],
        })
        expect(payload.publications).toEqual([
            {
                publicationId: 'pub-1',
                expectedRevision: 7,
                targetContent: {
                    text: 'Edited text',
                    media: [{ assetId: 'asset-1', accessibilityText: 'A ferry' }],
                },
            },
        ])
    })

    it('omits the headline when the title is cleared and leaves unmatched drafts untouched', () => {
        const payload = buildCompositionPayload({
            post,
            publications: [
                publication({
                    content: { thread: [{ text: 'Hello world' }] },
                    state: 'draft',
                    scheduledAt: null,
                }),
            ],
            title: '  ',
            text: 'Edited',
            format: 'markdown',
            media: [],
            gif: null,
            newTimeOf: () => null,
        })
        expect(payload.sourceContent.headline).toBeUndefined()
        expect(payload.publications[0]?.targetContent).toBeUndefined()
    })

    it('leaves a channel the pictures and the alt text it has of its own', () => {
        const content = (channelId: string, media: readonly object[]) =>
            publication({ id: channelId, channelId, content: { text: 'Hello world', media } })
        const save = (more: Partial<Parameters<typeof buildCompositionPayload>[0]>) =>
            buildCompositionPayload({
                post: {
                    ...post,
                    sourceContent: {
                        ...post.sourceContent,
                        media: [{ assetId: 'a', accessibilityText: 'A ferry' }],
                    },
                },
                publications: [
                    content('own', [{ assetId: 'z' }]),
                    content('words', [{ assetId: 'a', accessibilityText: 'The last ferry' }]),
                    content('same', [{ assetId: 'a', accessibilityText: 'A ferry' }]),
                ],
                title: '',
                text: 'Edited',
                format: 'plain_text',
                media: [{ assetId: 'a', accessibilityText: 'A ferry' }, { assetId: 'b' }],
                gif: null,
                newTimeOf: () => null,
                ...more,
            }).publications.map(({ targetContent }) => targetContent?.media)

        expect(save({})).toEqual([
            [{ assetId: 'z' }],
            [{ assetId: 'a', accessibilityText: 'The last ferry' }, { assetId: 'b' }],
            [{ assetId: 'a', accessibilityText: 'A ferry' }, { assetId: 'b' }],
        ])
        expect(
            save({ mediaOf: id => (id === 'same' ? [{ assetId: 'b' }] : undefined) })[2]
        ).toEqual([{ assetId: 'b' }])
    })

    it('sends a changed time only to already scheduled publications', () => {
        const payload = buildCompositionPayload({
            post,
            publications: [
                publication(),
                publication({ id: 'pub-2', state: 'draft', scheduledAt: null }),
            ],
            title: '',
            text: 'Edited',
            format: 'plain_text',
            media: [],
            gif: null,
            newTimeOf: () => 2000,
        })
        expect(payload.publications[0]?.scheduledAt).toBe(2000)
        expect(payload.publications[1]?.scheduledAt).toBeUndefined()
    })

    it('moves only the publication whose time changed', () => {
        const payload = buildCompositionPayload({
            post,
            publications: [publication(), publication({ id: 'pub-2', scheduledAt: 3000 })],
            title: '',
            text: 'Edited',
            format: 'plain_text',
            media: [],
            gif: null,
            newTimeOf: ({ id }) => (id === 'pub-2' ? 4000 : null),
        })
        expect(payload.publications[0]?.scheduledAt).toBeUndefined()
        expect(payload.publications[1]?.scheduledAt).toBe(4000)
    })

    it('keeps the GIF of the post', () => {
        const gif = {
            provider: 'klipy' as const,
            id: 'cat',
            url: 'https://klipy.example/cat.gif',
            title: 'Cat',
            previewUrl: 'https://klipy.example/cat-small.gif',
        }
        const save = { post, publications: [], title: '', text: 'A', format: 'plain_text' as const }
        const saved = buildCompositionPayload({ ...save, media: [], gif, newTimeOf: () => null })
        expect(saved.sourceContent.gif).toEqual(gif)
    })

    it('skips publications that are no longer editable', () => {
        const payload = buildCompositionPayload({
            post,
            publications: [publication({ state: 'published' })],
            title: '',
            text: 'Edited',
            format: 'plain_text',
            media: [],
            gif: null,
            newTimeOf: () => null,
        })
        expect(payload.publications).toEqual([])
    })
})

describe('isCompositionConflict', () => {
    it('recognizes the server revision conflict', () => {
        expect(isCompositionConflict(new MobileApiError(409, 'write_conflict', 'Conflict'))).toBe(
            true
        )
        expect(isCompositionConflict(new MobileApiError(409, 'conflict', 'Conflict'))).toBe(true)
        expect(isCompositionConflict(new MobileApiError(500, 'request_failed', ''))).toBe(false)
        expect(isCompositionConflict(new Error('boom'))).toBe(false)
    })
})
