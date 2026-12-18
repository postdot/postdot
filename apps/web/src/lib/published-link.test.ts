import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { publishedLinkDecision } from './published-link'

// QA1A-22 / GH #471: the field carried `type="url"` inside a dialog whose confirm is a plain
// button, so the browser never checked it. These are the answers the field's own rule gives;
// the rule itself is shared with the API and tested in `@postdot/core`.

test('a link that is not a web address is refused in the product’s words', () => {
    expect(publishedLinkDecision('not-a-url')).toEqual({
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
    expect(publishedLinkDecision('  https://example.test/published  ')).toEqual({
        externalUrl: 'https://example.test/published',
        kind: 'record',
    })
})

test('an empty field records the publication without a link', () => {
    expect(publishedLinkDecision('   ')).toEqual({ externalUrl: undefined, kind: 'record' })
})
