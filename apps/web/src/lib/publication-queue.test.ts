import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'
import {
    agendaSections,
    confirmedChannelProgress,
    groupQueuePublicationsByPost,
    filterQueueByTags,
    filterQueuePublications,
    isQueueFilter,
    prioritizeQueuePublications,
    showsConfirmProgress,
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
        clientReview: null,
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

test('lists the unfinished composer draft with the drafts (PUB-10)', () => {
    const composerDraft = {
        id: 'composer-1',
        projectId: 'project-1',
        updatedAt: 50,
        title: 'Spring tide',
        excerpt: null,
        channelIds: ['channel-1'],
        hasMedia: false,
    }
    // Agenda order: an undated draft sits in the unscheduled section.
    const sections = agendaSections(
        [publication('draft')],
        'posts',
        'queue',
        new Set(),
        'UTC',
        1_000,
        composerDraft
    )
    expect(sections).toEqual([
        {
            id: 'unscheduled',
            items: [
                expect.objectContaining({
                    publications: [expect.objectContaining({ id: 'draft' })],
                }),
                expect.objectContaining({ composerDraft, publications: [], time: null }),
            ],
        },
    ])
    // Edited order (the Drafts tab default): the freshest draft comes first.
    const edited = agendaSections(
        [publication('draft', { updatedAt: 10 })],
        'posts',
        'updated_desc',
        new Set(),
        'UTC',
        1_000,
        composerDraft
    )
    expect(edited[0]?.items[0]?.composerDraft).toEqual(composerDraft)
    // Without a composer draft the sections are unchanged.
    expect(
        agendaSections([publication('draft')], 'posts', 'queue', new Set(), 'UTC', 1_000)
    ).toEqual(
        sections.map(section => ({
            ...section,
            items: section.items.filter(item => item.composerDraft === undefined),
        }))
    )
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

test('orders a post by project channel order within a shared slot, not by publication id', () => {
    const channelOrder = new Map([
        ['channel-a', 0],
        ['channel-b', 1],
    ])
    // The second channel was created first and its publication id sorts first; the
    // project's channel order still puts its sibling first.
    const second = publication('aaa', {
        channelId: 'channel-b',
        createdAt: 1,
        postId: 'shared',
        scheduledAt: 10,
        state: 'scheduled',
    })
    const first = publication('zzz', {
        channelId: 'channel-a',
        createdAt: 2,
        postId: 'shared',
        scheduledAt: 10,
        state: 'scheduled',
    })

    expect(groupQueuePublicationsByPost([second, first], channelOrder)).toEqual([
        { postId: 'shared', publications: [first, second] },
    ])
    const sections = agendaSections(
        [second, first],
        'posts',
        'queue',
        new Set(),
        'UTC',
        0,
        undefined,
        channelOrder
    )
    expect(sections[0]?.items[0]?.publications.map(item => item.id)).toEqual(['zzz', 'aaa'])
})

test('breaks a shared-slot queue tie by publication creation order', () => {
    const later = publication('aaa', {
        channelId: 'channel-a',
        createdAt: 2,
        postId: 'shared',
        scheduledAt: 10,
        state: 'scheduled',
    })
    const earlier = publication('zzz', {
        channelId: 'channel-a',
        createdAt: 1,
        postId: 'shared',
        scheduledAt: 10,
        state: 'scheduled',
    })

    expect(groupQueuePublicationsByPost([later, earlier])).toEqual([
        { postId: 'shared', publications: [earlier, later] },
    ])
})

// QA N3: a post is Planned while any of its channels waits, so the queue says how much of it is
// confirmed rather than showing a second state word that hides what is left.
describe('confirmed channel progress', () => {
    test('counts the channels a post no longer has to confirm', () => {
        expect(
            confirmedChannelProgress([
                publication('confirmed', { state: 'scheduled' }),
                publication('waiting-a', { state: 'planned' }),
                publication('waiting-b', { state: 'planned' }),
                publication('waiting-c', { state: 'planned' }),
            ])
        ).toEqual({ confirmed: 1, total: 4 })
        expect(
            confirmedChannelProgress([
                publication('a', { state: 'planned' }),
                publication('b', { state: 'planned' }),
            ])
        ).toEqual({ confirmed: 0, total: 2 })
    })

    test('states progress only for a partly confirmed post', () => {
        expect(showsConfirmProgress({ confirmed: 1, total: 4 })).toBe(true)
        // Nothing to confirm yet: the chips already say Planned, so a "0 of 4" would add noise.
        expect(showsConfirmProgress({ confirmed: 0, total: 4 })).toBe(false)
        // Fully confirmed: the post is simply Scheduled.
        expect(showsConfirmProgress({ confirmed: 4, total: 4 })).toBe(false)
    })
})
