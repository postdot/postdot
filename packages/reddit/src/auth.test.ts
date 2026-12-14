import { describe, expect, test } from 'bun:test'

import {
    isRedditAccessToken,
    isRedditApiBaseUrl,
    isRedditClientSecret,
    isRedditFlairId,
    isRedditLinkUrl,
    isRedditSubreddit,
    normalizeRedditAccessToken,
    normalizeRedditApiBaseUrl,
    normalizeRedditClientSecret,
    normalizeRedditFlairId,
    normalizeRedditLinkUrl,
    normalizeRedditPermalink,
    normalizeRedditSubreddit,
} from './index'

describe('Reddit access token', () => {
    test('trims outer whitespace and accepts opaque tokens', () => {
        expect(normalizeRedditAccessToken('  token-value-123  ')).toBe('token-value-123')
        expect(isRedditAccessToken('token-value-123')).toBe(true)
    })

    test('rejects empty, whitespace and control characters', () => {
        for (const value of ['', '   ', 'has space', 'has\ttab', 'has\nnewline', 'a\u0001b']) {
            expect(isRedditAccessToken(value)).toBe(false)
            expect(() => normalizeRedditAccessToken(value)).toThrow(TypeError)
        }
    })
})

describe('Reddit client secret', () => {
    test('trims outer whitespace and rejects inner whitespace', () => {
        expect(normalizeRedditClientSecret('  secret-1  ')).toBe('secret-1')
        expect(isRedditClientSecret('has space')).toBe(false)
        expect(() => normalizeRedditClientSecret('')).toThrow(TypeError)
    })
})

describe('Reddit subreddit', () => {
    test('accepts bare names and strips r/ prefixes and trailing slashes', () => {
        expect(normalizeRedditSubreddit('postdot')).toBe('postdot')
        expect(normalizeRedditSubreddit('r/postdot')).toBe('postdot')
        expect(normalizeRedditSubreddit('/r/PostDot_1/')).toBe('PostDot_1')
        expect(normalizeRedditSubreddit('  AskReddit  ')).toBe('AskReddit')
        expect(isRedditSubreddit('rust')).toBe(true)
    })

    test('rejects malformed names', () => {
        for (const value of [
            '',
            '   ',
            'ab',
            'a'.repeat(22),
            'has space',
            'dash-name',
            'with/slash',
            'name?query',
            'name#hash',
            'r/',
            '/r/',
        ]) {
            expect(isRedditSubreddit(value)).toBe(false)
            expect(() => normalizeRedditSubreddit(value)).toThrow(TypeError)
        }
    })
})

describe('Reddit flair ID', () => {
    test('accepts opaque identifiers and trims whitespace', () => {
        expect(normalizeRedditFlairId('  t5_abc123  ')).toBe('t5_abc123')
        expect(normalizeRedditFlairId('9f2c1ab4')).toBe('9f2c1ab4')
        expect(isRedditFlairId('has space')).toBe(false)
        expect(() => normalizeRedditFlairId('')).toThrow(TypeError)
    })
})

describe('Reddit API base URL', () => {
    test('accepts the default host and strips trailing slashes', () => {
        expect(normalizeRedditApiBaseUrl('https://oauth.reddit.com/')).toBe(
            'https://oauth.reddit.com'
        )
        expect(normalizeRedditApiBaseUrl('https://oauth.reddit.com')).toBe(
            'https://oauth.reddit.com'
        )
        expect(isRedditApiBaseUrl('https://www.reddit.com')).toBe(true)
    })

    test('accepts loopback HTTP for local tests', () => {
        expect(normalizeRedditApiBaseUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787')
        expect(normalizeRedditApiBaseUrl('http://localhost:8787')).toBe('http://localhost:8787')
    })

    test('rejects non-loopback HTTP, credentials, query and fragment', () => {
        for (const value of [
            'http://oauth.reddit.com',
            'https://user:pass@oauth.reddit.com',
            'https://oauth.reddit.com?x=1',
            'https://oauth.reddit.com#frag',
            'not a url',
            '',
        ]) {
            expect(isRedditApiBaseUrl(value)).toBe(false)
            expect(() => normalizeRedditApiBaseUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Reddit link URL', () => {
    test('accepts HTTP and HTTPS URLs and returns the canonical href', () => {
        expect(normalizeRedditLinkUrl('https://example.com/post')).toBe('https://example.com/post')
        expect(normalizeRedditLinkUrl('http://example.com/post')).toBe('http://example.com/post')
        expect(isRedditLinkUrl('https://example.com')).toBe(true)
    })

    test('rejects other schemes, credentials and empty values', () => {
        for (const value of [
            '',
            'ftp://example.com/post',
            'javascript:alert(1)',
            'https://user:pass@example.com/post',
            'example.com/post',
        ]) {
            expect(isRedditLinkUrl(value)).toBe(false)
            expect(() => normalizeRedditLinkUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Reddit permalink', () => {
    test('accepts HTTPS permalinks and rejects HTTP or credential URLs', () => {
        expect(normalizeRedditPermalink('https://www.reddit.com/r/rust/comments/abc/title/')).toBe(
            'https://www.reddit.com/r/rust/comments/abc/title/'
        )
        expect(normalizeRedditPermalink('http://www.reddit.com/r/rust/comments/abc/')).toBeNull()
        expect(normalizeRedditPermalink('https://user:pass@www.reddit.com/x')).toBeNull()
        expect(normalizeRedditPermalink('not a url')).toBeNull()
    })
})
