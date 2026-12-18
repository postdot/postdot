import { describe, expect, it } from 'bun:test'

import {
    isLemmyAccessToken,
    isLemmyCommunityId,
    isLemmyCommunityName,
    isLemmyPostUrl,
    isLemmySiteUrl,
    normalizeLemmyAccessToken,
    normalizeLemmyCommunityId,
    normalizeLemmyCommunityName,
    normalizeLemmyPostUrl,
    normalizeLemmySiteUrl,
} from './auth'

describe('Lemmy site URL normalization', () => {
    it('strips trailing slashes and keeps an installation path', () => {
        expect(normalizeLemmySiteUrl('https://lemmy.world/')).toBe('https://lemmy.world')
        expect(normalizeLemmySiteUrl('https://example.com/lemmy/')).toBe(
            'https://example.com/lemmy'
        )
    })

    it('allows loopback HTTP for local development', () => {
        expect(normalizeLemmySiteUrl('http://localhost:8536')).toBe('http://localhost:8536')
        expect(normalizeLemmySiteUrl('http://127.0.0.1:8536')).toBe('http://127.0.0.1:8536')
    })

    it('rejects plain HTTP, credentials, queries and fragments', () => {
        expect(isLemmySiteUrl('http://lemmy.world')).toBe(false)
        expect(isLemmySiteUrl('https://user:pass@lemmy.world')).toBe(false)
        expect(isLemmySiteUrl('https://lemmy.world/?x=1')).toBe(false)
        expect(isLemmySiteUrl('https://lemmy.world/#top')).toBe(false)
        expect(isLemmySiteUrl(' lemmy.world')).toBe(false)
        expect(isLemmySiteUrl('')).toBe(false)
    })
})

describe('Lemmy access token normalization', () => {
    it('trims outer whitespace and keeps the JWT', () => {
        expect(normalizeLemmyAccessToken('  eyJhbGciOiJIUzI1NiJ9.eyJpZCI6MX0.sig  ')).toBe(
            'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6MX0.sig'
        )
    })

    it('rejects empty and whitespace-bearing tokens', () => {
        expect(isLemmyAccessToken('')).toBe(false)
        expect(isLemmyAccessToken('   ')).toBe(false)
        expect(isLemmyAccessToken('two words')).toBe(false)
        expect(isLemmyAccessToken('line\nbreak')).toBe(false)
    })
})

describe('Lemmy community name normalization', () => {
    it('keeps simple community names', () => {
        expect(normalizeLemmyCommunityName(' technology ')).toBe('technology')
        expect(normalizeLemmyCommunityName('ask_postdot_2')).toBe('ask_postdot_2')
    })

    it('rejects empty names, federation suffixes and whitespace', () => {
        expect(isLemmyCommunityName('')).toBe(false)
        expect(isLemmyCommunityName('tech@lemmy.world')).toBe(false)
        expect(isLemmyCommunityName('two words')).toBe(false)
        expect(isLemmyCommunityName('a/b')).toBe(false)
    })
})

describe('Lemmy community ID normalization', () => {
    it('accepts positive integers and decimal strings', () => {
        expect(normalizeLemmyCommunityId(42)).toBe(42)
        expect(normalizeLemmyCommunityId(' 42 ')).toBe(42)
    })

    it('rejects zero, negatives and non-numeric values', () => {
        expect(isLemmyCommunityId(0)).toBe(false)
        expect(isLemmyCommunityId(-1)).toBe(false)
        expect(isLemmyCommunityId(1.5)).toBe(false)
        expect(isLemmyCommunityId('abc')).toBe(false)
        expect(isLemmyCommunityId('')).toBe(false)
    })
})

describe('Lemmy post URL normalization', () => {
    it('keeps absolute HTTPS links', () => {
        expect(normalizeLemmyPostUrl('https://example.com/story')).toBe('https://example.com/story')
    })

    it('rejects non-HTTPS schemes and credential-bearing links', () => {
        expect(isLemmyPostUrl('http://example.com/story')).toBe(false)
        expect(isLemmyPostUrl('javascript:alert(1)')).toBe(false)
        expect(isLemmyPostUrl('data:text/plain,hi')).toBe(false)
        expect(isLemmyPostUrl('https://user:pass@example.com/')).toBe(false)
        expect(isLemmyPostUrl('https://example.com/a b')).toBe(false)
        expect(isLemmyPostUrl('/relative/path')).toBe(false)
    })
})
