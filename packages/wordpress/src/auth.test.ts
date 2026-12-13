import { describe, expect, test } from 'bun:test'

import {
    createWordPressBasicAuthorization,
    isWordPressApplicationPassword,
    isWordPressSiteUrl,
    isWordPressUsername,
    normalizeWordPressApplicationPassword,
    normalizeWordPressSiteUrl,
    normalizeWordPressUsername,
    packWordPressCredentials,
    parseWordPressCredentials,
} from './index'

describe('WordPress site URL', () => {
    test('normalizes HTTPS addresses and strips trailing slashes', () => {
        expect(normalizeWordPressSiteUrl('https://Blog.Example.test/')).toBe(
            'https://blog.example.test'
        )
        expect(normalizeWordPressSiteUrl('https://example.com/blog')).toBe(
            'https://example.com/blog'
        )
        expect(normalizeWordPressSiteUrl('https://example.com/blog/')).toBe(
            'https://example.com/blog'
        )
        expect(normalizeWordPressSiteUrl('http://localhost:8080')).toBe('http://localhost:8080')
        expect(normalizeWordPressSiteUrl('http://127.0.0.1:8080/wp')).toBe(
            'http://127.0.0.1:8080/wp'
        )
        expect(isWordPressSiteUrl('https://example.test')).toBe(true)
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
            expect(isWordPressSiteUrl(value)).toBe(false)
            expect(() => normalizeWordPressSiteUrl(value)).toThrow(TypeError)
        }
    })
})

describe('WordPress credentials', () => {
    test('trims usernames and rejects colons', () => {
        expect(normalizeWordPressUsername('  editor  ')).toBe('editor')
        expect(isWordPressUsername('editor')).toBe(true)
        for (const value of ['', '   ', 'user:name', 'user\nname']) {
            expect(isWordPressUsername(value)).toBe(false)
            expect(() => normalizeWordPressUsername(value)).toThrow(TypeError)
        }
    })

    test('trims application passwords and preserves inner grouping spaces', () => {
        expect(normalizeWordPressApplicationPassword('  correct horse battery staple  ')).toBe(
            'correct horse battery staple'
        )
        expect(isWordPressApplicationPassword('correct horse')).toBe(true)
        for (const value of ['', '   ']) {
            expect(isWordPressApplicationPassword(value)).toBe(false)
            expect(() => normalizeWordPressApplicationPassword(value)).toThrow(TypeError)
        }
    })

    test('builds a UTF-8 safe Basic authorization header', () => {
        const header = createWordPressBasicAuthorization('editor', 'correct horse')
        expect(header).toBe(
            `Basic ${Buffer.from('editor:correct horse', 'utf8').toString('base64')}`
        )
        const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8')
        expect(decoded).toBe('editor:correct horse')
        expect(() => createWordPressBasicAuthorization('user:name', 'secret')).toThrow(TypeError)
    })

    test('packs and parses stored credentials without leaking malformed values', () => {
        const packed = packWordPressCredentials(' editor ', ' correct horse ')
        expect(parseWordPressCredentials(packed)).toEqual({
            username: 'editor',
            applicationPassword: 'correct horse',
        })
        expect(parseWordPressCredentials('not-json')).toBeNull()
        expect(parseWordPressCredentials('{"username":"editor"}')).toBeNull()
        expect(
            parseWordPressCredentials('{"username":"user:name","applicationPassword":"x"}')
        ).toBeNull()
    })
})
