import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import {
    PublicationClientReviewLine,
    publicationClientReviewText,
} from './publication-client-review'

const decidedAt = Date.UTC(2026, 11, 18, 9, 30)
const longComment =
    'The first paragraph names the contractor twice and the photo shows the old bridge, so please rework both before this goes out.'

test('an approval reads as who approved it and when', () => {
    const text = publicationClientReviewText(
        { decision: 'approved', reviewerName: 'Camille Roux', comment: null, decidedAt },
        'UTC',
        'en'
    )
    expect(text).toContain('Camille Roux')
    expect(text).toContain('18')
    expect(text).not.toContain('{')
})

test('a changes request keeps the comment and a long one stays readable in full', () => {
    const review = {
        decision: 'changes_requested' as const,
        reviewerName: 'Camille Roux',
        comment: longComment,
        decidedAt,
    }
    const text = publicationClientReviewText(review, 'UTC', 'en')
    expect(text).toContain('Camille Roux')
    // The line is cut; the whole text is one disclosure away.
    expect(text).toContain('…')
    expect(text).not.toContain(longComment)
    const html = renderToStaticMarkup(
        <PublicationClientReviewLine review={review} timeZone="UTC" locale="en" />
    )
    expect(html).toContain('<details')
    expect(html).toContain(longComment)
})

test('a comment that fits is shown whole, without a disclosure', () => {
    const html = renderToStaticMarkup(
        <PublicationClientReviewLine
            review={{
                decision: 'changes_requested',
                reviewerName: 'Sam Okafor',
                comment: 'Please name the contractor.',
                decidedAt,
            }}
            timeZone="UTC"
            locale="en"
        />
    )
    expect(html).toContain('Please name the contractor.')
    expect(html).not.toContain('<details')
})

test('the date follows the locale’s own digits and month names', () => {
    const review = {
        decision: 'approved' as const,
        reviewerName: 'Camille Roux',
        comment: null,
        decidedAt,
    }
    const arabic = publicationClientReviewText(review, 'UTC', 'ar')
    // Arabic reads its own month name and, on an Arabic page, Arabic-Indic digits.
    expect(arabic).toMatch(/[\u0660-\u0669]/)
    expect(arabic).not.toMatch(/December/)
})
