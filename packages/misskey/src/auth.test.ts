import { describe, expect, test } from 'bun:test'

import {
    isMisskeyAccessToken,
    isMisskeySiteUrl,
    normalizeMisskeyAccessToken,
    normalizeMisskeySiteUrl,
} from './index'

describe('Misskey server URL', () => {
    test('normalizes HTTPS origins and strips trailing slashes', () => {
        expect(normalizeMisskeySiteUrl('https://Misskey.IO/')).toBe('https://misskey.io')
        expect(normalizeMisskeySiteUrl('https://social.example.com')).toBe(
            'https://social.example.com'
        )
        expect(normalizeMisskeySiteUrl('https://social.example.com/')).toBe(
            'https://social.example.com'
        )
        expect(normalizeMisskeySiteUrl('http://localhost:3000')).toBe('http://localhost:3000')
        expect(normalizeMisskeySiteUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
        expect(normalizeMisskeySiteUrl('http://[::1]:8080/')).toBe('http://[::1]:8080')
        expect(isMisskeySiteUrl('https://misskey.io')).toBe(true)
    })

    test('rejects insecure, credentialed, path, query and fragment addresses', () => {
        const invalid = [
            'http://misskey.io',
            'https://user:secret@misskey.io',
            'https://misskey.io/?draft=1',
            'https://misskey.io/#top',
            'https://misskey.io/notes',
            'https://misskey.io/api',
            'ftp://misskey.io',
            ' https://misskey.io',
            'misskey.io',
            '',
        ]
        for (const value of invalid) {
            expect(isMisskeySiteUrl(value)).toBe(false)
            expect(() => normalizeMisskeySiteUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Misskey access token', () => {
    test('trims outer whitespace and accepts opaque tokens', () => {
        expect(normalizeMisskeyAccessToken('  abcDEF123-_  ')).toBe('abcDEF123-_')
        expect(isMisskeyAccessToken('abcDEF123')).toBe(true)
    })

    test('rejects empty, whitespace-containing and control-character tokens', () => {
        for (const value of ['', '   ', 'has space', 'has\ttab', 'has\nnewline', 'ab']) {
            expect(isMisskeyAccessToken(value)).toBe(false)
            expect(() => normalizeMisskeyAccessToken(value)).toThrow(TypeError)
        }
    })
})
