import { expect, test } from 'bun:test'

import { parseAssistantPublishedUrl } from './assistant-approval'

test('accepts explicit HTTP(S) addresses and returns the canonical form', () => {
    expect(parseAssistantPublishedUrl('https://Example.com/a b')).toBe('https://example.com/a%20b')
    expect(parseAssistantPublishedUrl(' http://example.com ')).toBe('http://example.com/')
    expect(parseAssistantPublishedUrl(undefined)).toBeUndefined()
    expect(parseAssistantPublishedUrl('  ')).toBeUndefined()
})

test('rejects unsafe or ambiguous published addresses', () => {
    for (const value of [
        'javascript:alert(1)',
        'data:text/html,x',
        '//example.com/a',
        'https:///example.com',
        'https:/\\example.com',
        'https://user@example.com/',
        'https://example.com/\u0000',
        'https://example.com/\u007F',
        'example.com',
        42,
    ]) {
        expect(parseAssistantPublishedUrl(value)).toBeNull()
    }
})
