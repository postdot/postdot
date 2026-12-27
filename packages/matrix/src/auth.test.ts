import { describe, expect, test } from 'bun:test'

import {
    isMatrixAccessToken,
    isMatrixHomeserverUrl,
    isMatrixRoomId,
    isMatrixTransactionId,
    normalizeMatrixAccessToken,
    normalizeMatrixHomeserverUrl,
    normalizeMatrixRoomId,
    normalizeMatrixTransactionId,
} from './index'

describe('Matrix homeserver URL', () => {
    test('accepts HTTPS and loopback HTTP, preserves base paths, and strips trailing slashes', () => {
        expect(normalizeMatrixHomeserverUrl('https://matrix.org')).toBe('https://matrix.org')
        expect(normalizeMatrixHomeserverUrl('https://matrix.org/')).toBe('https://matrix.org')
        expect(normalizeMatrixHomeserverUrl('https://chat.example.com///')).toBe(
            'https://chat.example.com'
        )
        expect(normalizeMatrixHomeserverUrl('https://chat.example.com/matrix/')).toBe(
            'https://chat.example.com/matrix'
        )
        expect(normalizeMatrixHomeserverUrl('http://localhost:8008')).toBe('http://localhost:8008')
        expect(normalizeMatrixHomeserverUrl('http://127.0.0.1:8008/')).toBe('http://127.0.0.1:8008')
        expect(isMatrixHomeserverUrl('https://matrix.org')).toBe(true)
        expect(isMatrixHomeserverUrl('https://chat.example.com/matrix')).toBe(true)
    })

    test('rejects insecure, credentialed, query, and fragment addresses', () => {
        for (const value of [
            'http://matrix.org',
            'https://user:secret@matrix.org',
            'https://matrix.org?x=1',
            'https://matrix.org#top',
            'ftp://matrix.org',
            ' https://matrix.org',
            'matrix.org',
            '',
        ]) {
            expect(isMatrixHomeserverUrl(value)).toBe(false)
            expect(() => normalizeMatrixHomeserverUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Matrix room ID', () => {
    test('accepts internal room IDs and trims outer whitespace', () => {
        expect(normalizeMatrixRoomId('  !abc123:matrix.org  ')).toBe('!abc123:matrix.org')
        expect(normalizeMatrixRoomId('!opaque:chat.example:8448')).toBe('!opaque:chat.example:8448')
        expect(isMatrixRoomId('!abc123:matrix.org')).toBe(true)
    })

    test('accepts room version 12 room IDs without a server name', () => {
        expect(normalizeMatrixRoomId('!abc123v12')).toBe('!abc123v12')
        expect(normalizeMatrixRoomId('  !opaque-only  ')).toBe('!opaque-only')
        expect(isMatrixRoomId('!abc123v12')).toBe(true)
    })

    test('rejects names, aliases and malformed room IDs', () => {
        for (const value of [
            '',
            '   ',
            'general',
            '#room:matrix.org',
            'abc123:matrix.org',
            '!',
            '!:matrix.org',
            '!abc123:',
            '!abc 123:matrix.org',
            '!ab\tc:matrix.org',
        ]) {
            expect(isMatrixRoomId(value)).toBe(false)
            expect(() => normalizeMatrixRoomId(value)).toThrow(TypeError)
        }
    })
})

describe('Matrix access token', () => {
    test('trims outer whitespace and accepts opaque tokens', () => {
        expect(normalizeMatrixAccessToken('  syt_token-abc  ')).toBe('syt_token-abc')
        expect(isMatrixAccessToken('syt_token-abc')).toBe(true)
    })

    test('rejects empty, whitespace and control characters', () => {
        for (const value of ['', '   ', 'has space', 'has\ttab', 'has\nnewline', 'ab']) {
            expect(isMatrixAccessToken(value)).toBe(false)
            expect(() => normalizeMatrixAccessToken(value)).toThrow(TypeError)
        }
    })
})

describe('Matrix transaction ID', () => {
    test('accepts single path segment values', () => {
        expect(normalizeMatrixTransactionId('  postdot-123-1  ')).toBe('postdot-123-1')
        expect(isMatrixTransactionId('postdot-123-1')).toBe(true)
    })

    test('rejects empty, whitespace, control and slash values', () => {
        for (const value of ['', '   ', 'has space', 'a/b', 'ab']) {
            expect(isMatrixTransactionId(value)).toBe(false)
            expect(() => normalizeMatrixTransactionId(value)).toThrow(TypeError)
        }
    })
})
