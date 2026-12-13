import { describe, expect, test } from 'bun:test'

import {
    isMicropubAccessToken,
    isMicropubEndpointUrl,
    normalizeMicropubAccessToken,
    normalizeMicropubEndpointUrl,
} from './index'

describe('Micropub endpoint URL', () => {
    test('normalizes HTTPS addresses, preserves subpaths and strips trailing slashes', () => {
        expect(normalizeMicropubEndpointUrl('https://Micro.blog/micropub')).toBe(
            'https://micro.blog/micropub'
        )
        expect(normalizeMicropubEndpointUrl('https://micro.blog/micropub/')).toBe(
            'https://micro.blog/micropub'
        )
        expect(normalizeMicropubEndpointUrl('https://example.com/')).toBe('https://example.com')
        expect(normalizeMicropubEndpointUrl('https://example.com/blog/micropub')).toBe(
            'https://example.com/blog/micropub'
        )
        expect(normalizeMicropubEndpointUrl('http://localhost:8080/micropub')).toBe(
            'http://localhost:8080/micropub'
        )
        expect(normalizeMicropubEndpointUrl('http://127.0.0.1:8080/micropub')).toBe(
            'http://127.0.0.1:8080/micropub'
        )
        expect(normalizeMicropubEndpointUrl('http://[::1]:8080/micropub')).toBe(
            'http://[::1]:8080/micropub'
        )
        expect(isMicropubEndpointUrl('https://micro.blog/micropub')).toBe(true)
    })

    test('rejects insecure, credentialed, query and fragment addresses', () => {
        const invalid = [
            'http://example.test/micropub',
            'https://user:secret@example.test/micropub',
            'https://user@example.test/micropub',
            'https://example.test/micropub?q=config',
            'https://example.test/micropub#top',
            'ftp://example.test/micropub',
            ' https://example.test/micropub',
            'example.test/micropub',
            '',
        ]
        for (const value of invalid) {
            expect(isMicropubEndpointUrl(value)).toBe(false)
            expect(() => normalizeMicropubEndpointUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Micropub access token', () => {
    test('trims tokens and rejects whitespace and control characters', () => {
        expect(normalizeMicropubAccessToken('  abc123def456  ')).toBe('abc123def456')
        expect(isMicropubAccessToken('abc123def456')).toBe(true)
        for (const value of ['', '   ', 'token with spaces', 'token\nline', 'token\tvalue']) {
            expect(isMicropubAccessToken(value)).toBe(false)
            expect(() => normalizeMicropubAccessToken(value)).toThrow(TypeError)
        }
    })

    test('rejects tokens longer than the maximum', () => {
        expect(isMicropubAccessToken('x'.repeat(4_097))).toBe(false)
        expect(isMicropubAccessToken('x'.repeat(4_096))).toBe(true)
    })
})
