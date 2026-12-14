import { describe, expect, test } from 'bun:test'

import {
    isMediumAccessToken,
    isMediumApiBaseUrl,
    isMediumCanonicalUrl,
    isMediumId,
    normalizeMediumAccessToken,
    normalizeMediumApiBaseUrl,
    normalizeMediumCanonicalUrl,
    normalizeMediumId,
    normalizeMediumPostUrl,
} from './index'

describe('Medium access token', () => {
    test('trims outer whitespace and accepts opaque tokens', () => {
        expect(normalizeMediumAccessToken('  token-value-123  ')).toBe('token-value-123')
        expect(isMediumAccessToken('token-value-123')).toBe(true)
    })

    test('rejects empty, whitespace and control characters', () => {
        for (const value of ['', '   ', 'has space', 'has\ttab', 'has\nnewline', 'ab']) {
            expect(isMediumAccessToken(value)).toBe(false)
            expect(() => normalizeMediumAccessToken(value)).toThrow(TypeError)
        }
    })
})

describe('Medium identifier', () => {
    test('trims outer whitespace and rejects inner whitespace', () => {
        expect(normalizeMediumId('  user-1  ')).toBe('user-1')
        expect(isMediumId('has space')).toBe(false)
        expect(isMediumId('')).toBe(false)
        expect(() => normalizeMediumId('a b')).toThrow(TypeError)
    })
})

describe('Medium API base URL', () => {
    test('accepts the fixed HTTPS base and strips trailing slashes', () => {
        expect(normalizeMediumApiBaseUrl('https://api.medium.com/v1/')).toBe(
            'https://api.medium.com/v1'
        )
        expect(isMediumApiBaseUrl('https://api.medium.com/v1')).toBe(true)
    })

    test('accepts loopback HTTP for local tests', () => {
        expect(normalizeMediumApiBaseUrl('http://127.0.0.1:4010/v1')).toBe(
            'http://127.0.0.1:4010/v1'
        )
    })

    test('rejects non-HTTPS, credentials, query and fragment', () => {
        for (const value of [
            'http://api.medium.com/v1',
            'https://user:pass@api.medium.com/v1',
            'https://api.medium.com/v1?x=1',
            'https://api.medium.com/v1#top',
            'not a url',
            '',
        ]) {
            expect(isMediumApiBaseUrl(value)).toBe(false)
        }
    })
})

describe('Medium canonical URL', () => {
    test('accepts public HTTP and HTTPS URLs and returns the href', () => {
        expect(normalizeMediumCanonicalUrl('https://example.com/post')).toBe(
            'https://example.com/post'
        )
        expect(isMediumCanonicalUrl('http://blog.example.com/a?b=1')).toBe(true)
    })

    test('rejects non-HTTP schemes, credentials, and private or local hosts', () => {
        for (const value of [
            '',
            'not a url',
            'ftp://example.com/post',
            'javascript:alert(1)',
            'https://user:pass@example.com/post',
            'http://localhost/post',
            'http://127.0.0.1/post',
            'http://192.168.1.10/post',
            'http://10.0.0.5/post',
            'http://service.internal/post',
            'http://printer.local/post',
        ]) {
            expect(isMediumCanonicalUrl(value)).toBe(false)
            expect(() => normalizeMediumCanonicalUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Medium post URL', () => {
    test('accepts HTTPS links and rejects other values', () => {
        expect(normalizeMediumPostUrl('https://medium.com/@ann/title-abc')).toBe(
            'https://medium.com/@ann/title-abc'
        )
        expect(normalizeMediumPostUrl('http://medium.com/@ann/title-abc')).toBeNull()
        expect(normalizeMediumPostUrl('not a url')).toBeNull()
    })
})
