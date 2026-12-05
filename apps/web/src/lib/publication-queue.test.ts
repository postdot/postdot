import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'
import {
    groupQueuePublicationsByPost,
    filterQueueByTags,
    filterQueuePublications,
    isQueueFilter,
    prioritizeQueuePublications,
} from '@/lib/publication-queue'

type TestPublicationSummary = PublicationSummary & {
    readonly tagIds?: readonly string[]
}

function publication(
    id: string,
    overrides: Partial<TestPublicationSummary> = {}
): TestPublicationSummary {
    return {
        channelName: 'Channel',
        createdAt: 1,
        deliveryMode: 'automatic',
        draftDiffersFromTarget: false,
        draftReviewState: 'compatible',
        draftRevision: 1,
        id,
        postId: `post-${id}`,
        postTitle: id,
        projectId: 'project-1',
        scheduledAt: null,
        state: 'draft',
        tagIds: [],
        updatedAt: 1,
        ...overrides,
    } as PublicationSummary
}

describe('publication queue filters', () => {
    const publications = [
        publication('draft'),
        publication('scheduled', { scheduledAt: 2, state: 'scheduled' }),
        publication('manual', { deliveryMode: 'manual' }),
        publication('due', { deliveryMode: 'manual', scheduledAt: 3, state: 'ready' }),
        publication('failed', { scheduledAt: 4, state: 'failed' }),
        publication('review', { draftReviewState: 'review_required' }),
    ]

    test('lists no channel under the trash filter, which shows deleted posts instead', () => {
        expect(isQueueFilter('deleted')).toBe(true)
        expect(filterQueuePublications(publications, new Set(['due']), 'deleted')).toEqual([])
    })

    test('keeps the source order for the all filter', () => {
        expect(filterQueuePublications(publications, new Set(['due']), 'all')).toEqual(publications)
    })

    test('puts actionable work first and completed history last without reordering peers', () => {
        const mixed = [
            publication('published', { state: 'published' }),
            publication('draft-a'),
            publication('scheduled-a', { state: 'scheduled' }),
            publication('failed', { state: 'failed' }),
            publication('due', { deliveryMode: 'manual', state: 'ready' }),
            publication('draft-b'),
            publication('cancelled', { state: 'cancelled' }),
        ]

        expect(prioritizeQueuePublications(mixed, new Set(['due'])).map(item => item.id)).toEqual([
            'failed',
            'due',
            'scheduled-a',
            'draft-a',
            'draft-b',
            'published',
            'cancelled',
        ])
    })

    test('uses durable due ids for the attention filter', () => {
        expect(filterQueuePublications(publications, new Set(['due']), 'attention')).toEqual([
            publications[3]!,
            publications[4]!,
            publications[5]!,
        ])
    })

    test('filters scheduled and manual work without changing order', () => {
        expect(filterQueuePublications(publications, new Set(), 'scheduled')).toEqual([
            publications[1]!,
        ])
        expect(filterQueuePublications(publications, new Set(), 'manual')).toEqual([
            publications[2]!,
            publications[3]!,
        ])
        expect(filterQueuePublications(publications, new Set(), 'draft')).toEqual([
            publications[0]!,
            publications[2]!,
            publications[5]!,
        ])
    })

    test('moves cancelled work out of the active queue into its own filter', () => {
        const cancelled = publication('cancelled', { deliveryMode: 'manual', state: 'cancelled' })
        const withHistory = [...publications, cancelled]
        expect(filterQueuePublications(withHistory, new Set(['due']), 'all')).toEqual(publications)
        expect(filterQueuePublications(withHistory, new Set(), 'manual')).not.toContain(cancelled)
        expect(filterQueuePublications(withHistory, new Set(), 'cancelled')).toEqual([cancelled])
    })

    test('requires every selected tag', () => {
        const tagged = [
            publication('release', { tagIds: ['release', 'external'] }),
            publication('internal', { tagIds: ['release'] }),
        ]

        expect(filterQueueByTags(tagged, ['release'])).toEqual(tagged)
        expect(filterQueueByTags(tagged, ['release', 'external'])).toEqual([tagged[0]!])
        expect(filterQueueByTags(tagged, [])).toEqual(tagged)
    })
})

test('groups filtered destinations by first occurrence without changing input or adding siblings', () => {
    const first = publication('failed', { postId: 'shared', state: 'failed' })
    const second = publication('scheduled', { postId: 'other', state: 'scheduled' })
    const third = publication('published', { postId: 'shared', state: 'published' })
    const input = [first, second, third]
    expect(groupQueuePublicationsByPost(input)).toEqual([
        { postId: 'shared', publications: [first, third] },
        { postId: 'other', publications: [second] },
    ])
    expect(input).toEqual([first, second, third])
    expect(groupQueuePublicationsByPost([third])).toEqual([
        { postId: 'shared', publications: [third] },
    ])
    expect(groupQueuePublicationsByPost([])).toEqual([])
})
