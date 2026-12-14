import { describe, expect, test } from 'bun:test'

import {
    isPixelfedAccessToken,
    isPixelfedInstanceUrl,
    normalizePixelfedAccessToken,
    normalizePixelfedInstanceUrl,
} from './index'

describe('Pixelfed installation URL', () => {
    test('normalizes HTTPS origins and strips trailing slashes', () => {
        expect(normalizePixelfedInstanceUrl('https://Pixelfed.Social/')).toBe(
            'https://pixelfed.social'
        )
        expect(normalizePixelfedInstanceUrl('https://photos.example.com')).toBe(
            'https://photos.example.com'
        )
        expect(normalizePixelfedInstanceUrl('https://photos.example.com/')).toBe(
            'https://photos.example.com'
        )
        expect(normalizePixelfedInstanceUrl('http://localhost:8080')).toBe('http://localhost:8080')
        expect(normalizePixelfedInstanceUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
        expect(normalizePixelfedInstanceUrl('http://[::1]:8080/')).toBe('http://[::1]:8080')
        expect(isPixelfedInstanceUrl('https://pixelfed.social')).toBe(true)
    })

    test('rejects insecure, credentialed, path, query and fragment addresses', () => {
        const invalid = [
            'http://pixelfed.social',
            'https://user:secret@pixelfed.social',
            'https://pixelfed.social/?draft=1',
            'https://pixelfed.social/#top',
            'https://pixelfed.social/p/postdot',
            'https://pixelfed.social/api/v1',
            'ftp://pixelfed.social',
            ' https://pixelfed.social',
            'pixelfed.social',
            '',
        ]
        for (const value of invalid) {
            expect(isPixelfedInstanceUrl(value)).toBe(false)
            expect(() => normalizePixelfedInstanceUrl(value)).toThrow(TypeError)
        }
    })

    test('rejects link-local and metadata destinations before any request', () => {
        const blocked = [
            'https://169.254.169.254',
            'https://169.254.1.9',
            'https://metadata.google.internal',
            'https://instance-data',
            'https://metadata.azure.com',
            'https://pixelfed.local',
            'https://pixelfed.localhost',
            'https://[fd00::1]',
            'https://[fe80::1]',
        ]
        for (const value of blocked) {
            expect(isPixelfedInstanceUrl(value)).toBe(false)
            expect(() => normalizePixelfedInstanceUrl(value)).toThrow(TypeError)
        }
        // A public address literal stays a valid shape; the outbound policy
        // still decides whether Postdot may reach it.
        expect(isPixelfedInstanceUrl('https://93.184.216.34')).toBe(true)
    })

    test('rejects an over-long installation URL', () => {
        const host = `${'a'.repeat(2_048)}.example.com`
        expect(isPixelfedInstanceUrl(`https://${host}`)).toBe(false)
    })
})

describe('Pixelfed access token', () => {
    test('trims outer whitespace and keeps an opaque token', () => {
        expect(normalizePixelfedAccessToken('  token-value_123  ')).toBe('token-value_123')
        expect(isPixelfedAccessToken('token-value_123')).toBe(true)
    })

    test('rejects blank, inner-whitespace and over-long tokens', () => {
        const invalid = [
            '',
            '   ',
            'token value',
            'token\tvalue',
            'token\nvalue',
            'a'.repeat(4_097),
        ]
        for (const value of invalid) {
            expect(isPixelfedAccessToken(value)).toBe(false)
            expect(() => normalizePixelfedAccessToken(value)).toThrow(TypeError)
        }
    })
})
