import { expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'

import {
    queueRowBucket,
    queueSelectionRowCount,
    queueTabCounts,
    queueTabPublications,
} from './publication-queue-page'

const due = new Set<string>()

let sequence = 0

/** One channel of one post, in the shape the queue receives. */
function publication(overrides: Partial<PublicationSummary> & { postId?: string }) {
    sequence += 1
    const id = overrides.id ?? `publication-${sequence}`
    return {
        channelId: 'channel-linkedin',
        channelName: 'Field Notes LinkedIn',
        channelProfileId: 'linkedin',
        createdAt: 1,
        createdByActorId: 'member-1',
        draftDiffersFromTarget: false,
        clientReview: null,
        draftReviewState: 'compatible',
        draftRevision: 1,
        draftSourceRevision: 1,
        deliveryMode: 'manual',
        errorMessage: null,
        externalId: null,
        externalUrl: null,
        id,
        lastAssessedProfileVersionId: null,
        lastEditedAt: 1,
        mediaAssetIds: [],
        mediaCount: 0,
        postId: overrides.postId ?? `post-${id}`,
        postTitle: 'A post',
        profileAssessmentIssues: [],
        projectId: 'project-1',
        publishedAt: null,
        publishedByActorId: null,
        reviewState: 'not_required',
        scheduledAt: null,
        scheduledByActorId: null,
        sourceExcerpt: null,
        state: 'scheduled',
        stateChangedByActorId: 'member-1',
        tagIds: [],
        targetRevisionId: null,
        updatedAt: 1,
        ...overrides,
    } as PublicationSummary
}

function counts(publications: readonly PublicationSummary[], view: 'posts' | 'queue') {
    return queueTabCounts({
        composerDraftRows: 0,
        duePublicationIds: due,
        publications,
        trashedRows: 0,
        view,
    })
}

test('All equals the sum of the state tabs, in both bases (QA1A-25)', () => {
    const onePostOnThreeChannels = [
        publication({ postId: 'post-a', state: 'scheduled' }),
        publication({ postId: 'post-a', state: 'draft' }),
        publication({ postId: 'post-a', state: 'published' }),
        publication({ postId: 'post-b', state: 'published' }),
    ]

    for (const view of ['posts', 'queue'] as const) {
        const tabs = counts(onePostOnThreeChannels, view)
        expect(tabs.all).toBe(
            tabs.attention + tabs.scheduled + tabs.draft + tabs.published + tabs.cancelled
        )
        expect(tabs.all).toBe(view === 'posts' ? 2 : 4)
    }
})

test('a post that went two ways is one row in one tab, never a row in two tabs', () => {
    const wentTwoWays = [
        publication({ channelId: 'channel-linkedin', postId: 'post-mixed', state: 'published' }),
        publication({ channelId: 'channel-mastodon', postId: 'post-mixed', state: 'cancelled' }),
    ]

    // By post: the row leads with the work that is still live, so it is not history twice.
    expect(queueRowBucket(wentTwoWays, due)).toBe('published')
    const posts = counts(wentTwoWays, 'posts')
    expect(posts).toMatchObject({ all: 1, cancelled: 0, published: 1 })
    expect(queueTabPublications(wentTwoWays, due, 'posts', 'published')).toHaveLength(2)
    expect(queueTabPublications(wentTwoWays, due, 'posts', 'cancelled')).toHaveLength(0)

    // By channel each row is one publication, so both states are listed and still add up.
    const channels = counts(wentTwoWays, 'queue')
    expect(channels).toMatchObject({ all: 1, cancelled: 1, published: 1 })
})

test('cancelled work is history: it leaves All and stays under its own tab', () => {
    const publications = [
        publication({ postId: 'post-live', state: 'scheduled' }),
        publication({ postId: 'post-cancelled', state: 'cancelled' }),
    ]

    const tabs = counts(publications, 'posts')
    expect(tabs.all).toBe(1)
    expect(tabs.cancelled).toBe(1)
    expect(
        queueTabPublications(publications, due, 'posts', 'all').map(item => item.postId)
    ).toEqual(['post-live'])
    expect(
        queueTabPublications(publications, due, 'posts', 'cancelled').map(item => item.postId)
    ).toEqual(['post-cancelled'])
})

test('work that needs a hand is counted where the row says so, not also as scheduled', () => {
    const failedPublication = publication({ postId: 'post-failed', state: 'failed' })
    const scheduledPublication = publication({ postId: 'post-scheduled', state: 'scheduled' })

    const tabs = queueTabCounts({
        composerDraftRows: 0,
        duePublicationIds: due,
        publications: [failedPublication, scheduledPublication],
        trashedRows: 0,
        view: 'posts',
    })

    expect(tabs).toMatchObject({ all: 2, attention: 1, scheduled: 1 })
    expect(
        queueTabPublications([failedPublication, scheduledPublication], due, 'posts', 'scheduled')
    ).toEqual([scheduledPublication])
})

test('a due publication is the row that needs a hand, whatever state it is in', () => {
    const duePublication = publication({ id: 'publication-due', state: 'scheduled' })
    const later = publication({ id: 'publication-later', state: 'scheduled' })

    const tabs = queueTabCounts({
        composerDraftRows: 0,
        duePublicationIds: new Set(['publication-due']),
        publications: [duePublication, later],
        trashedRows: 0,
        view: 'queue',
    })

    expect(tabs).toMatchObject({ all: 2, attention: 1, scheduled: 1 })
})

test('a past-due manual row is Needs attention by post, never Scheduled (issue #646)', () => {
    const pastDue = publication({
        deliveryMode: 'manual',
        id: 'publication-past-due',
        postId: 'post-past-due',
        scheduledAt: 1,
        state: 'scheduled',
    })
    const upcoming = publication({
        deliveryMode: 'manual',
        id: 'publication-upcoming',
        postId: 'post-upcoming',
        scheduledAt: 9_999_999,
        state: 'scheduled',
    })
    const dueNow = new Set(['publication-past-due'])

    expect(queueRowBucket([pastDue], dueNow)).toBe('attention')
    const tabs = queueTabCounts({
        composerDraftRows: 0,
        duePublicationIds: dueNow,
        publications: [pastDue, upcoming],
        trashedRows: 0,
        view: 'posts',
    })
    expect(tabs).toMatchObject({ all: 2, attention: 1, scheduled: 1 })
    expect(queueTabPublications([pastDue, upcoming], dueNow, 'posts', 'scheduled')).toEqual([
        upcoming,
    ])
    expect(queueTabPublications([pastDue, upcoming], dueNow, 'posts', 'attention')).toEqual([
        pastDue,
    ])
})

test('the composer draft is a row in All and in Drafts, on either basis', () => {
    const publications = [publication({ postId: 'post-a', state: 'scheduled' })]

    for (const view of ['posts', 'queue'] as const) {
        const withoutDraft = queueTabCounts({
            composerDraftRows: 0,
            duePublicationIds: due,
            publications,
            trashedRows: 0,
            view,
        })
        const withDraft = queueTabCounts({
            composerDraftRows: 1,
            duePublicationIds: due,
            publications,
            trashedRows: 0,
            view,
        })

        expect(withDraft.all).toBe(withoutDraft.all + 1)
        expect(withDraft.draft).toBe(withoutDraft.draft + 1)
    }
})

test('the tabs add up to All whichever tab is open', () => {
    const publications = [
        publication({ postId: 'post-a', state: 'scheduled' }),
        publication({ postId: 'post-b', state: 'draft' }),
        publication({ postId: 'post-c', state: 'published' }),
        publication({ postId: 'post-d', state: 'cancelled' }),
    ]

    const tabs = counts(publications, 'posts')
    for (const tab of [
        'all',
        'attention',
        'scheduled',
        'draft',
        'published',
        'cancelled',
    ] as const) {
        const listed = queueTabPublications(publications, due, 'posts', tab)
        const rows = new Set(listed.map(item => item.postId)).size
        const stated = tab === 'all' ? tabs.all : tabs[tab]
        expect(rows).toBe(stated)
    }
})

test('a selection counts the rows a person ticked, not the channels behind them', () => {
    const onePostOnTwoChannels = [{ postId: 'post-a' }, { postId: 'post-a' }, { postId: 'post-b' }]

    expect(queueSelectionRowCount(onePostOnTwoChannels, 'posts')).toBe(2)
    expect(queueSelectionRowCount(onePostOnTwoChannels, 'queue')).toBe(3)
    expect(queueSelectionRowCount([], 'posts')).toBe(0)
})
