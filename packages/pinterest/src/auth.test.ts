import { describe, expect, it } from 'bun:test'

import {
    isPinterestAccessToken,
    isPinterestBoardId,
    isPinterestImageUrl,
    isPinterestLinkUrl,
    normalizePinterestAccessToken,
    normalizePinterestBoardId,
    normalizePinterestImageUrl,
    normalizePinterestLinkUrl,
    redactPinterestSecret,
} from './auth'

describe('Pinterest access token', () => {
    it('trims outer whitespace and accepts a single opaque token', () => {
        expect(normalizePinterestAccessToken('  token-value  ')).toBe('token-value')
        expect(isPinterestAccessToken('token-value')).toBe(true)
    })

    it('rejects empty, whitespace-bearing and control-bearing tokens', () => {
        expect(isPinterestAccessToken('')).toBe(false)
        expect(isPinterestAccessToken('   ')).toBe(false)
        expect(isPinterestAccessToken('two words')).toBe(false)
        expect(isPinterestAccessToken('tab\ttoken')).toBe(false)
        expect(isPinterestAccessToken('x'.repeat(4_097))).toBe(false)
        expect(() => normalizePinterestAccessToken('two words')).toThrow(TypeError)
    })
})

describe('Pinterest board ID', () => {
    it('accepts numeric and opaque board identifiers', () => {
        expect(normalizePinterestBoardId(' 549755885166 ')).toBe('549755885166')
        expect(isPinterestBoardId('board_1-2')).toBe(true)
    })

    it('rejects empty, spaced and path-bearing board IDs', () => {
        expect(isPinterestBoardId('')).toBe(false)
        expect(isPinterestBoardId('two words')).toBe(false)
        expect(isPinterestBoardId('../boards')).toBe(false)
        expect(isPinterestBoardId('a'.repeat(65))).toBe(false)
        expect(() => normalizePinterestBoardId('')).toThrow(TypeError)
    })
})

describe('Pinterest link and image URLs', () => {
    it('accepts HTTPS URLs with query strings and fragments', () => {
        expect(normalizePinterestLinkUrl('https://example.com/pin?x=1#top')).toBe(
            'https://example.com/pin?x=1#top'
        )
        expect(isPinterestImageUrl('https://cdn.example.com/a.png?sig=abc')).toBe(true)
        expect(isPinterestLinkUrl('http://localhost:3000/pin')).toBe(true)
    })

    it('rejects non-HTTPS schemes, credentials and malformed values', () => {
        expect(isPinterestLinkUrl('http://example.com/pin')).toBe(false)
        expect(isPinterestLinkUrl('javascript:alert(1)')).toBe(false)
        expect(isPinterestLinkUrl('ftp://example.com/file')).toBe(false)
        expect(isPinterestLinkUrl('https://user:pass@example.com/pin')).toBe(false)
        expect(isPinterestLinkUrl('https://example.com/two words')).toBe(false)
        expect(isPinterestLinkUrl('not a url')).toBe(false)
        expect(isPinterestImageUrl('data:image/png;base64,AAAA')).toBe(false)
        expect(() => normalizePinterestImageUrl('http://example.com/a.png')).toThrow(TypeError)
    })
})

describe('Pinterest secret redaction', () => {
    it('scrubs every occurrence of the secret from a summary', () => {
        expect(redactPinterestSecret('token TOKEN failed TOKEN', 'TOKEN')).toBe(
            'token [redacted] failed [redacted]'
        )
        expect(redactPinterestSecret('plain', '')).toBe('plain')
    })
})
