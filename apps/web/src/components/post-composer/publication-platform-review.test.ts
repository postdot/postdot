import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { reviewedQuoteLink } from './publication-platform-review'

// GH #471: the quote link in the platform review accepted any string, so "not-a-url" was
// recorded as the quote post's link. These are the answers the review's Done button takes
// from what a person typed.

test('a quote link that is not a web address is refused in the product’s words', () => {
    expect(reviewedQuoteLink({ action: 'quote', observed: 'done', typed: 'not-a-url' })).toEqual({
        refusal: m.publication_outcome_external_url_invalid(),
    })
})

test('a checked quote post records its link normalised', () => {
    expect(
        reviewedQuoteLink({
            action: 'quote',
            observed: 'done',
            typed: '  https://example.test/quote  ',
        })
    ).toEqual({ externalUrl: 'https://example.test/quote' })
})

test('an empty link is not a refusal: the quote post is recorded without one', () => {
    expect(reviewedQuoteLink({ action: 'quote', observed: 'done', typed: '   ' })).toEqual({
        externalUrl: undefined,
    })
})

test('no other answer carries a link, so a stray value in the field records nothing', () => {
    expect(
        reviewedQuoteLink({ action: 'quote', observed: 'not_done', typed: 'not-a-url' })
    ).toEqual({ externalUrl: undefined })
    expect(reviewedQuoteLink({ action: 'comment', observed: 'done', typed: 'not-a-url' })).toEqual({
        externalUrl: undefined,
    })
})
