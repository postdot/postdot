import { describe, expect, it } from 'bun:test'

import type { PublicationClientReview } from '@postdot/client'

import {
    clientReviewCommentIsTruncated,
    clientReviewCommentPreview,
    fillClientReviewTemplate,
} from './client-review'

function review(overrides: Partial<PublicationClientReview> = {}): PublicationClientReview {
    return {
        decision: 'changes_requested',
        reviewerName: 'Alicia',
        comment: 'Please shorten the second paragraph.',
        decidedAt: 1000,
        ...overrides,
    }
}

describe('clientReviewCommentPreview', () => {
    it('collapses whitespace and keeps short comments whole', () => {
        expect(clientReviewCommentPreview('  Please\n shorten   it. ')).toBe('Please shorten it.')
    })

    it('cuts a long comment at the preview length', () => {
        const preview = clientReviewCommentPreview('a'.repeat(120))
        expect(preview.length).toBeLessThanOrEqual(80)
        expect(preview.endsWith('…')).toBe(true)
    })
})

describe('fillClientReviewTemplate', () => {
    it('fills name, date and comment placeholders', () => {
        expect(
            fillClientReviewTemplate('Approved by {name}, {date}', {
                name: 'Alicia',
                date: 'Mar 14',
            })
        ).toBe('Approved by Alicia, Mar 14')
        expect(
            fillClientReviewTemplate('Changes requested by {name}: {comment}', {
                name: 'Alicia',
                comment: 'Shorten it.',
            })
        ).toBe('Changes requested by Alicia: Shorten it.')
    })
})

describe('clientReviewCommentIsTruncated', () => {
    it('offers the disclosure only for long change requests', () => {
        expect(clientReviewCommentIsTruncated(review())).toBe(false)
        expect(clientReviewCommentIsTruncated(review({ comment: 'a'.repeat(120) }))).toBe(true)
        expect(
            clientReviewCommentIsTruncated(
                review({ decision: 'approved', comment: 'a'.repeat(120) })
            )
        ).toBe(false)
        expect(clientReviewCommentIsTruncated(review({ comment: null }))).toBe(false)
    })
})
