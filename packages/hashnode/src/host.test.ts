import { describe, expect, it } from 'bun:test'

import {
    normalizeHashnodeAccessToken,
    normalizeHashnodePublicationHost,
    slugifyHashnodeTag,
} from './host'

describe('Hashnode publication host normalization', () => {
    it('strips schemes and trailing slashes and lowercases the host', () => {
        expect(normalizeHashnodePublicationHost('https://blog.example.com/')).toBe(
            'blog.example.com'
        )
        expect(normalizeHashnodePublicationHost('http://blog.example.com')).toBe('blog.example.com')
        expect(normalizeHashnodePublicationHost('  USERNAME.Hashnode.dev///  ')).toBe(
            'username.hashnode.dev'
        )
        expect(normalizeHashnodePublicationHost('https://blog.example.com/some/path')).toBe(
            'blog.example.com'
        )
    })

    it('rejects blank, spaced, dotted-incorrect, credentialed, and non-http hosts', () => {
        for (const value of [
            '',
            '   ',
            'blog .example.com',
            'localhost',
            '-bad.example.com',
            'https://user:secret@blog.example.com',
            'ftp://blog.example.com',
            'not a url://x',
        ]) {
            expect(() => normalizeHashnodePublicationHost(value)).toThrow(TypeError)
        }
    })
})

describe('Hashnode access token normalization', () => {
    it('trims surrounding whitespace and rejects blank or spaced tokens', () => {
        expect(normalizeHashnodeAccessToken('  hn_token_123  ')).toBe('hn_token_123')
        expect(() => normalizeHashnodeAccessToken('')).toThrow(TypeError)
        expect(() => normalizeHashnodeAccessToken('has space')).toThrow(TypeError)
    })
})

describe('Hashnode tag slugs', () => {
    it('creates slugs from names with case, spaces, punctuation, and accents', () => {
        expect(slugifyHashnodeTag('Product News')).toBe('product-news')
        expect(slugifyHashnodeTag('C++ & Friends!')).toBe('c-friends')
        expect(slugifyHashnodeTag('Café')).toBe('cafe')
        expect(slugifyHashnodeTag('  --Already Slugged--  ')).toBe('already-slugged')
        expect(slugifyHashnodeTag('!!!')).toBeNull()
        expect(slugifyHashnodeTag('   ')).toBeNull()
    })
})
