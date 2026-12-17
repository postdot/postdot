import { expect, test } from 'bun:test'

import { publishedLinkDecision } from './published-link'

// GH #471: two fields accepted any string a person typed as a published link, so "not-a-url"
// was stored and later drawn as a link that opens nothing. One rule now decides it for every
// field and for the endpoints behind them.

test('a web address is recorded in one normalized shape', () => {
    expect(publishedLinkDecision('  https://example.test/published  ')).toEqual({
        externalUrl: 'https://example.test/published',
        kind: 'record',
    })
    expect(publishedLinkDecision('http://example.test/post')).toEqual({
        externalUrl: 'http://example.test/post',
        kind: 'record',
    })
    expect(publishedLinkDecision('HTTPS://Example.Test/Path')).toEqual({
        externalUrl: 'https://example.test/Path',
        kind: 'record',
    })
})

test('anything that is not a web address is refused rather than stored', () => {
    for (const typed of [
        'not-a-url',
        'example.test/post',
        'javascript:alert(1)',
        'mailto:desk@example.test',
        'https://',
    ]) {
        expect(publishedLinkDecision(typed)).toEqual({ kind: 'refuse' })
    }
})

test('an empty field records a publication without a link', () => {
    expect(publishedLinkDecision('   ')).toEqual({ externalUrl: undefined, kind: 'record' })
    expect(publishedLinkDecision(undefined)).toEqual({ externalUrl: undefined, kind: 'record' })
})
