import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from './api'
import { bulkEditDiffPreview, bulkEditPostDiffs, type BulkEditSelection } from './bulk-edit-diff'

function publication(
    postId: string,
    options: {
        channelId?: string
        id?: string
        state?: PublicationSummary['state']
        tagIds?: readonly string[]
    } = {}
): PublicationSummary {
    return {
        id: options.id ?? `${postId}-${options.channelId ?? 'linkedin'}`,
        postId,
        channelId: options.channelId ?? 'linkedin',
        state: options.state ?? 'scheduled',
        scheduledAt: Date.UTC(2035, 2, 14, 8, 30),
        publishedAt: null,
        deliveryMode: 'automatic',
        draftReviewState: 'compatible',
        createdAt: Date.UTC(2026, 11, 16, 12, 46),
        updatedAt: Date.UTC(2026, 11, 16, 12, 46),
        lastEditedAt: Date.UTC(2026, 11, 16, 12, 46),
        tagIds: [...(options.tagIds ?? [])],
    } as unknown as PublicationSummary
}

const tags = [
    { id: 'announcement', name: 'Announcement' },
    { id: 'interview', name: 'Interview' },
]
const channels = [
    { id: 'linkedin', name: 'Field Notes on LinkedIn' },
    { id: 'bluesky', name: 'Field Notes on Bluesky' },
]

function selection(overrides: Partial<BulkEditSelection> = {}): BulkEditSelection {
    return {
        addTagIds: new Set<string>(),
        removeTagIds: new Set<string>(),
        addChannelIds: new Set<string>(),
        removeChannelIds: new Set<string>(),
        shifts: false,
        ...overrides,
    }
}

describe('bulk edit per-post diff', () => {
    test('names what each post takes and what it already has', () => {
        const diffs = bulkEditPostDiffs({
            publications: [
                publication('tagged', { tagIds: ['announcement'] }),
                publication('fresh'),
                // Both publications of this post carry the tag, so the post already has it.
                publication('both', { tagIds: ['announcement'], channelId: 'bluesky' }),
                publication('both', { tagIds: ['announcement'] }),
            ],
            selection: selection({
                addTagIds: new Set(['announcement']),
                addChannelIds: new Set(['bluesky']),
            }),
            tags,
            channels,
        })

        const byPost = new Map(diffs.map(diff => [diff.postId, diff]))

        expect(byPost.get('fresh')).toMatchObject({
            addedTags: ['Announcement'],
            addedChannels: ['Field Notes on Bluesky'],
            changes: true,
        })
        // A post that already carries the tag says so instead of promising a change.
        expect(byPost.get('both')).toMatchObject({
            addedTags: [],
            addedChannels: [],
            alreadyTagged: ['Announcement'],
            alreadyOnChannels: ['Field Notes on Bluesky'],
            changes: false,
        })
        // One channel of the post is not enough for the post to count as tagged... it is:
        // the tag sits on both publications here. Removing it is a real change on this post.
        expect(
            bulkEditPostDiffs({
                publications: [publication('mixed', { tagIds: [] }), publication('mixed')],
                selection: selection({ addTagIds: new Set(['announcement']) }),
                tags,
                channels,
            })[0]
        ).toMatchObject({ addedTags: ['Announcement'], alreadyTagged: [] })
    })

    test('a tag on one publication of a post is not the whole post', () => {
        const [diff] = bulkEditPostDiffs({
            publications: [
                publication('split', { tagIds: ['announcement'] }),
                publication('split', { channelId: 'bluesky' }),
            ],
            selection: selection({ addTagIds: new Set(['announcement']) }),
            tags,
            channels,
        })

        expect(diff).toMatchObject({ addedTags: ['Announcement'], alreadyTagged: [] })
    })

    test('one publication carrying a tag is still work to remove', () => {
        const [diff] = bulkEditPostDiffs({
            publications: [
                publication('split', { tagIds: ['announcement'] }),
                publication('split', { channelId: 'bluesky' }),
            ],
            selection: selection({ removeTagIds: new Set(['announcement']) }),
            tags,
            channels,
        })

        expect(diff).toMatchObject({ removedTags: ['Announcement'], notTagged: [], changes: true })
    })

    test('a cancelled publication neither takes nor holds a tag', () => {
        const [diff] = bulkEditPostDiffs({
            publications: [
                publication('mixed', { tagIds: ['announcement'] }),
                publication('mixed', { channelId: 'bluesky', state: 'cancelled' }),
            ],
            selection: selection({ removeTagIds: new Set(['announcement']) }),
            tags,
            channels,
        })

        expect(diff).toMatchObject({ removedTags: ['Announcement'], changes: true })
    })

    test('a removal a post does not need says so instead of counting', () => {
        const [diff] = bulkEditPostDiffs({
            publications: [publication('plain')],
            selection: selection({
                removeTagIds: new Set(['announcement']),
                removeChannelIds: new Set(['bluesky']),
            }),
            tags,
            channels,
        })

        expect(diff).toMatchObject({
            removedTags: [],
            removedChannels: [],
            notTagged: ['Announcement'],
            notOnChannels: ['Field Notes on Bluesky'],
            changes: false,
        })
    })

    test('a shift moves every post it names', () => {
        const diffs = bulkEditPostDiffs({
            publications: [publication('one'), publication('two', { channelId: 'bluesky' })],
            selection: selection({ shifts: true }),
            tags,
            channels,
        })

        expect(diffs.every(diff => diff.shifts && diff.changes)).toBe(true)
    })

    test('the preview shows five posts and counts the rest', () => {
        const diffs = Array.from({ length: 8 }, (_, index) => ({
            postId: `post-${index}`,
            changes: index !== 0,
        }))
        const { shown, hidden } = bulkEditDiffPreview(diffs)

        expect(shown).toHaveLength(5)
        expect(hidden).toBe(3)
        // A post with nothing to change never pushes a post that changes out of the list.
        expect(shown.some(diff => diff.postId === 'post-0')).toBe(false)
    })

    test('a short list counts nothing', () => {
        const { shown, hidden } = bulkEditDiffPreview([{ postId: 'only', changes: true }])

        expect(shown).toHaveLength(1)
        expect(hidden).toBe(0)
    })
})
