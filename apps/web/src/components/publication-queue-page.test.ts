import { expect, test } from 'bun:test'

import { queueSelectionRowCount, queueTabCounts } from './publication-queue-page'

/**
 * A summary where the two bases disagree on purpose: three channels carry two posts, so a
 * post fanned out to several channels counts once as a post and twice as publications.
 */
function summary() {
    return {
        cancelled: 2,
        draft: 1,
        manual: 2,
        posts: {
            active: 2,
            cancelled: 1,
            draft: 1,
            manual: 1,
            published: 1,
            scheduled: 1,
        },
        published: 1,
        scheduled: 2,
        total: 5,
    }
}

test('by post counts posts, so a post fanned out to two channels counts once', () => {
    const counts = queueTabCounts({
        attentionRows: 0,
        composerDraftRows: 0,
        summary: summary(),
        trashedRows: 0,
        view: 'posts',
    })

    expect(counts).toEqual({
        all: 2,
        attention: 0,
        cancelled: 1,
        deleted: 0,
        draft: 1,
        manual: 1,
        published: 1,
        scheduled: 1,
    })
})

test('by channel counts publications, the rows that view lists', () => {
    const counts = queueTabCounts({
        attentionRows: 1,
        composerDraftRows: 0,
        summary: summary(),
        trashedRows: 3,
        view: 'queue',
    })

    // Five publications in the set, two of them cancelled.
    expect(counts.all).toBe(3)
    expect(counts.scheduled).toBe(2)
    expect(counts.draft).toBe(1)
    expect(counts.published).toBe(1)
    expect(counts.manual).toBe(2)
    expect(counts.cancelled).toBe(2)
    expect(counts.attention).toBe(1)
    expect(counts.deleted).toBe(3)
})

test('the composer draft is a row in All and in Drafts, on either basis', () => {
    for (const view of ['posts', 'queue'] as const) {
        const counts = queueTabCounts({
            attentionRows: 0,
            composerDraftRows: 1,
            summary: summary(),
            trashedRows: 0,
            view,
        })

        expect(counts.draft).toBe(
            queueTabCounts({
                attentionRows: 0,
                composerDraftRows: 0,
                summary: summary(),
                trashedRows: 0,
                view,
            }).draft + 1
        )
        expect(counts.all).toBeGreaterThan(0)
    }
})

test('a summary that reports fewer rows than cancelled work still counts zero, never less', () => {
    const counts = queueTabCounts({
        attentionRows: 0,
        composerDraftRows: 0,
        summary: {
            cancelled: 4,
            draft: 0,
            manual: 0,
            posts: { active: 0, cancelled: 0, draft: 0, manual: 0, published: 0, scheduled: 0 },
            published: 0,
            scheduled: 0,
            total: 1,
        },
        trashedRows: 0,
        view: 'queue',
    })

    expect(counts.all).toBe(0)
})

test('a selection counts the rows a person ticked, not the channels behind them', () => {
    const onePostOnTwoChannels = [{ postId: 'post-a' }, { postId: 'post-a' }, { postId: 'post-b' }]

    expect(queueSelectionRowCount(onePostOnTwoChannels, 'posts')).toBe(2)
    expect(queueSelectionRowCount(onePostOnTwoChannels, 'queue')).toBe(3)
    expect(queueSelectionRowCount([], 'posts')).toBe(0)
})
