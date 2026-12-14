import { describe, expect, test } from 'bun:test'

import {
    isThreadsAccessToken,
    isThreadsMediaUrl,
    isThreadsRedirectUri,
    isThreadsReplyControl,
    isThreadsUserId,
    normalizeThreadsAccessToken,
    normalizeThreadsMediaUrl,
    normalizeThreadsRedirectUri,
    normalizeThreadsReplyControl,
    normalizeThreadsUserId,
} from './index'

describe('Threads access token', () => {
    test('trims outer whitespace and accepts printable tokens', () => {
        expect(normalizeThreadsAccessToken('  token-value-123  ')).toBe('token-value-123')
        expect(isThreadsAccessToken('THQ-client-token_ABC.123')).toBe(true)
    })

    test('rejects blank, spaced and overlong tokens', () => {
        for (const value of ['', '   ', 'has space', 'has\ttab', 'x'.repeat(4097)]) {
            expect(isThreadsAccessToken(value)).toBe(false)
            expect(() => normalizeThreadsAccessToken(value)).toThrow(TypeError)
        }
        expect(isThreadsAccessToken(42)).toBe(false)
        expect(isThreadsAccessToken(null)).toBe(false)
    })
})

describe('Threads user ID', () => {
    test('accepts decimal identifiers', () => {
        expect(normalizeThreadsUserId(' 17841400008460056 ')).toBe('17841400008460056')
        expect(isThreadsUserId('42')).toBe(true)
    })

    test('rejects non-decimal identifiers', () => {
        for (const value of ['', '0', '0123', 'abc', '12a', '-1']) {
            expect(isThreadsUserId(value)).toBe(false)
            expect(() => normalizeThreadsUserId(value)).toThrow(TypeError)
        }
    })
})

describe('Threads reply control', () => {
    test('accepts the documented values', () => {
        for (const value of [
            'EVERYONE',
            'ACCOUNTS_YOU_FOLLOW',
            'MENTIONED_ONLY',
            'PARENT',
            'FOLLOWED_BY_AUTHOR',
        ] as const) {
            expect(isThreadsReplyControl(value)).toBe(true)
            expect(normalizeThreadsReplyControl(value)).toBe(value)
        }
    })

    test('rejects unknown values', () => {
        expect(isThreadsReplyControl('everyone')).toBe(false)
        expect(() => normalizeThreadsReplyControl('NOBODY')).toThrow(TypeError)
    })
})

describe('Threads media URL', () => {
    test('accepts public HTTPS addresses with signed queries', () => {
        const url = 'https://media.example.com/post/photo.jpg?token=abc&expires=9'
        expect(normalizeThreadsMediaUrl(url)).toBe(url)
        expect(isThreadsMediaUrl(url)).toBe(true)
        expect(isThreadsMediaUrl('https://cdn.example.net:8443/a/b.mp4')).toBe(true)
    })

    test('rejects insecure, credentialed, private and malformed addresses', () => {
        const invalid = [
            'http://media.example.com/photo.jpg',
            'https://user:secret@media.example.com/photo.jpg',
            'https://media.example.com/photo.jpg#fragment',
            'https://localhost/photo.jpg',
            'https://127.0.0.1/photo.jpg',
            'https://10.0.0.5/photo.jpg',
            'https://172.16.0.5/photo.jpg',
            'https://192.168.1.5/photo.jpg',
            'https://[::1]/photo.jpg',
            'https://service.local/photo.jpg',
            ' https://media.example.com/photo.jpg',
            'not a url',
            '',
        ]
        for (const value of invalid) {
            expect(isThreadsMediaUrl(value)).toBe(false)
            expect(() => normalizeThreadsMediaUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Threads redirect URI', () => {
    test('accepts HTTPS and loopback HTTP', () => {
        expect(normalizeThreadsRedirectUri('https://postdot.example.com/oauth/threads')).toBe(
            'https://postdot.example.com/oauth/threads'
        )
        expect(normalizeThreadsRedirectUri('http://localhost:3000/oauth/threads')).toBe(
            'http://localhost:3000/oauth/threads'
        )
    })

    test('rejects queries, fragments and non-loopback HTTP', () => {
        for (const value of [
            'http://postdot.example.com/oauth/threads',
            'https://postdot.example.com/oauth/threads?code=1',
            'https://postdot.example.com/oauth/threads#top',
            'https://user@postdot.example.com/oauth/threads',
        ]) {
            expect(isThreadsRedirectUri(value)).toBe(false)
            expect(() => normalizeThreadsRedirectUri(value)).toThrow(TypeError)
        }
    })
})
