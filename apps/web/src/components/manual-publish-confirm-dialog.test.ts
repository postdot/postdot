import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { publishedLinkDecision } from './manual-publish-confirm-dialog'

// QA1A-22: the field carried `type="url"` inside a dialog whose confirm is a plain button, so
// the browser never checked it and "not-a-url" was stored as the published link. These are the
// answers the field and the action take from what a person typed.

test('a link that is not a web address is refused in the product’s words', () => {
    const decision = publishedLinkDecision('not-a-url')

    expect(decision).toEqual({
        kind: 'refuse',
        sentence: m.publication_outcome_external_url_invalid(),
    })
})

test('a link without a scheme, or one that is not http(s), is refused rather than stored', () => {
    for (const typed of ['example.test/post', 'javascript:alert(1)', 'mailto:desk@example.test']) {
        expect(publishedLinkDecision(typed).kind).toBe('refuse')
    }
})

test('a web address is kept, so the publication records the link a person checked', () => {
    const decision = publishedLinkDecision('  https://example.test/published  ')

    expect(decision).toEqual({
        externalUrl: 'https://example.test/published',
        kind: 'record',
    })
    expect(publishedLinkDecision('http://example.test/post')).toEqual({
        externalUrl: 'http://example.test/post',
        kind: 'record',
    })
})

test('an empty field records the publication without a link', () => {
    expect(publishedLinkDecision('   ')).toEqual({ externalUrl: undefined, kind: 'record' })
})
