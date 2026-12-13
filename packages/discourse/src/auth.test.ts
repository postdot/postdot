import { describe, expect, test } from 'bun:test'

import {
    isDiscourseApiKey,
    isDiscourseApiUsername,
    isDiscourseCategoryId,
    isDiscourseSiteUrl,
    normalizeDiscourseApiKey,
    normalizeDiscourseApiUsername,
    normalizeDiscourseCategoryId,
    normalizeDiscourseSiteUrl,
    packDiscourseCredentials,
    parseDiscourseCredentials,
} from './index'

describe('Discourse site URL', () => {
    test('normalizes HTTPS addresses and strips trailing slashes', () => {
        expect(normalizeDiscourseSiteUrl('https://Meta.Discourse.org/')).toBe(
            'https://meta.discourse.org'
        )
        expect(normalizeDiscourseSiteUrl('https://example.com/forum')).toBe(
            'https://example.com/forum'
        )
        expect(normalizeDiscourseSiteUrl('https://example.com/forum/')).toBe(
            'https://example.com/forum'
        )
        expect(normalizeDiscourseSiteUrl('http://localhost:8080')).toBe('http://localhost:8080')
        expect(normalizeDiscourseSiteUrl('http://127.0.0.1:8080/forum')).toBe(
            'http://127.0.0.1:8080/forum'
        )
        expect(isDiscourseSiteUrl('https://meta.discourse.org')).toBe(true)
    })

    test('rejects insecure, credentialed and non-site addresses', () => {
        const invalid = [
            'http://example.test',
            'https://user:secret@example.test',
            'https://example.test/?draft=1',
            'https://example.test/#top',
            'ftp://example.test',
            ' https://example.test',
            'example.test',
            '',
        ]
        for (const value of invalid) {
            expect(isDiscourseSiteUrl(value)).toBe(false)
            expect(() => normalizeDiscourseSiteUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Discourse credentials', () => {
    test('trims API usernames and rejects whitespace and control characters', () => {
        expect(normalizeDiscourseApiUsername('  postdot-bot  ')).toBe('postdot-bot')
        expect(normalizeDiscourseApiUsername('system')).toBe('system')
        expect(isDiscourseApiUsername('postdot-bot')).toBe(true)
        for (const value of ['', '   ', 'two words', 'user\nname']) {
            expect(isDiscourseApiUsername(value)).toBe(false)
            expect(() => normalizeDiscourseApiUsername(value)).toThrow(TypeError)
        }
    })

    test('trims API keys and rejects whitespace and control characters', () => {
        expect(normalizeDiscourseApiKey('  abc123def456  ')).toBe('abc123def456')
        expect(isDiscourseApiKey('abc123def456')).toBe(true)
        for (const value of ['', '   ', 'key with spaces', 'key\nline']) {
            expect(isDiscourseApiKey(value)).toBe(false)
            expect(() => normalizeDiscourseApiKey(value)).toThrow(TypeError)
        }
    })

    test('accepts positive integer category IDs as numbers or strings', () => {
        expect(normalizeDiscourseCategoryId(42)).toBe(42)
        expect(normalizeDiscourseCategoryId(' 42 ')).toBe(42)
        expect(isDiscourseCategoryId(7)).toBe(true)
        for (const value of [0, -1, 1.5, '0', '-3', 'abc', '4.2', ''] as const) {
            expect(isDiscourseCategoryId(value)).toBe(false)
            expect(() => normalizeDiscourseCategoryId(value)).toThrow(TypeError)
        }
    })

    test('packs and parses stored credentials without leaking malformed values', () => {
        const packed = packDiscourseCredentials(' postdot-bot ', ' abc123 ', 42)
        expect(parseDiscourseCredentials(packed)).toEqual({
            apiUsername: 'postdot-bot',
            apiKey: 'abc123',
            categoryId: 42,
        })
        const withoutCategory = packDiscourseCredentials('system', 'abc123')
        expect(parseDiscourseCredentials(withoutCategory)).toEqual({
            apiUsername: 'system',
            apiKey: 'abc123',
            categoryId: null,
        })
        expect(parseDiscourseCredentials('not-json')).toBeNull()
        expect(parseDiscourseCredentials('{"apiUsername":"system"}')).toBeNull()
        expect(parseDiscourseCredentials('{"apiUsername":"two words","apiKey":"x"}')).toBeNull()
        expect(
            parseDiscourseCredentials('{"apiUsername":"system","apiKey":"x","categoryId":0}')
        ).toBeNull()
    })
})
