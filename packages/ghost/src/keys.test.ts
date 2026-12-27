import { describe, expect, test } from 'bun:test'

import {
    createGhostAdminToken,
    isGhostAdminApiKey,
    isGhostSiteUrl,
    normalizeGhostAdminApiKey,
    normalizeGhostSiteUrl,
    parseGhostAdminApiKey,
} from './index'

const KEY_ID = '0123456789abcdef01234567'
const KEY_SECRET = 'a'.repeat(64)
const API_KEY = `${KEY_ID}:${KEY_SECRET}`

function decodeBase64Url(segment: string): Record<string, unknown> {
    const base64 = segment.replaceAll('-', '+').replaceAll('_', '/')
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
    return JSON.parse(atob(padded)) as Record<string, unknown>
}

describe('Ghost Admin API key', () => {
    test('parses and normalizes a Custom Integration key', () => {
        expect(parseGhostAdminApiKey(API_KEY)).toEqual({ id: KEY_ID, secret: KEY_SECRET })
        expect(normalizeGhostAdminApiKey(`  ${API_KEY.toUpperCase()}  `)).toBe(API_KEY)
        expect(isGhostAdminApiKey(API_KEY)).toBe(true)
    })

    test('rejects malformed keys', () => {
        const invalid = [
            '',
            'plain-secret',
            `${KEY_ID}:short`,
            `${KEY_ID}:${'g'.repeat(64)}`,
            `${'z'.repeat(24)}:${KEY_SECRET}`,
            `${KEY_ID} ${KEY_SECRET}`,
            `${KEY_ID}:${KEY_SECRET}:extra`,
        ]
        for (const value of invalid) {
            expect(isGhostAdminApiKey(value)).toBe(false)
            expect(() => parseGhostAdminApiKey(value)).toThrow(TypeError)
        }
    })

    test('signs an HS256 JWT with the kid header and a sixty second expiry', async () => {
        const nowMs = 1_700_000_000_000
        const token = await createGhostAdminToken(API_KEY.toUpperCase(), nowMs)
        const [headerSegment, payloadSegment, signatureSegment] = token.split('.') as [
            string,
            string,
            string,
        ]

        expect(decodeBase64Url(headerSegment)).toEqual({
            alg: 'HS256',
            typ: 'JWT',
            kid: KEY_ID,
        })
        expect(decodeBase64Url(payloadSegment)).toEqual({
            iat: 1_700_000_000,
            exp: 1_700_000_060,
            aud: '/admin/',
        })
        expect(signatureSegment).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(token).not.toContain('=')

        const key = await crypto.subtle.importKey(
            'raw',
            new Uint8Array(Buffer.from(KEY_SECRET, 'hex')),
            { name: 'HMAC', hash: 'SHA-256' },
            false,
            ['verify']
        )
        const signingInput = new TextEncoder().encode(`${headerSegment}.${payloadSegment}`)
        const signature = new Uint8Array(Buffer.from(signatureSegment, 'base64url'))
        expect(await crypto.subtle.verify('HMAC', key, signature, signingInput)).toBe(true)
        const tampered = new Uint8Array(Buffer.from(signatureSegment, 'base64url'))
        tampered[0] = (tampered[0] ?? 0) ^ 1
        expect(await crypto.subtle.verify('HMAC', key, tampered, signingInput)).toBe(false)
    })

    test('rejects token creation for malformed keys and times', async () => {
        await expect(createGhostAdminToken('not-a-key')).rejects.toThrow(TypeError)
        await expect(createGhostAdminToken(API_KEY, -1)).rejects.toThrow(TypeError)
    })
})

describe('Ghost site URL', () => {
    test('normalizes HTTPS origins and subdirectory paths', () => {
        expect(normalizeGhostSiteUrl('https://Blog.Example.test/')).toBe(
            'https://blog.example.test'
        )
        expect(normalizeGhostSiteUrl('https://example.ghost.io')).toBe('https://example.ghost.io')
        expect(normalizeGhostSiteUrl('https://example.test/blog/')).toBe(
            'https://example.test/blog'
        )
        expect(normalizeGhostSiteUrl('http://localhost:2368')).toBe('http://localhost:2368')
        expect(isGhostSiteUrl('https://example.test')).toBe(true)
        expect(isGhostSiteUrl('https://example.test/blog')).toBe(true)
    })

    test('rejects insecure, credentialed, query, and fragment URLs', () => {
        const invalid = [
            'http://example.test',
            'https://user:secret@example.test',
            'https://example.test/?draft=1',
            'https://example.test/#top',
            'ftp://example.test',
            ' example.test',
            '',
        ]
        for (const value of invalid) {
            expect(isGhostSiteUrl(value)).toBe(false)
            expect(() => normalizeGhostSiteUrl(value)).toThrow(TypeError)
        }
    })
})
