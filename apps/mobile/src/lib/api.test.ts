import { describe, expect, it } from 'bun:test'

import {
    checkServer,
    extractSessionCookie,
    MobileApiError,
    parseApiError,
    signInWithEmail,
    unwrap,
} from './api'

function headersWith(cookies: readonly string[], getValue: string | null = null): Headers {
    return {
        get: (name: string) => (name.toLowerCase() === 'set-cookie' ? getValue : null),
        getSetCookie: () => [...cookies],
    } as unknown as Headers
}

describe('extractSessionCookie', () => {
    it('reads the session cookie pair from getSetCookie', () => {
        const headers = headersWith([
            'other=1; Path=/',
            'postdot.session_token=abc123; Max-Age=604800; Path=/; HttpOnly',
        ])
        expect(extractSessionCookie(headers)).toBe('postdot.session_token=abc123')
    })
    it('reads the session cookie from a combined set-cookie header', () => {
        const headers = headersWith([], 'postdot.session_token=xyz; Path=/, other=2; Path=/')
        expect(extractSessionCookie(headers)).toBe('postdot.session_token=xyz')
    })
    it('returns null when no session cookie is exposed', () => {
        expect(extractSessionCookie(headersWith(['other=1']))).toBeNull()
        expect(extractSessionCookie(headersWith([]))).toBeNull()
    })
})

describe('parseApiError', () => {
    it('reads the eden error envelope', () => {
        const error = parseApiError(403, { value: { error: { code: 'forbidden', message: 'No' } } })
        expect(error).toBeInstanceOf(MobileApiError)
        expect(error.status).toBe(403)
        expect(error.code).toBe('forbidden')
        expect(error.message).toBe('No')
    })
    it('reads a plain error body', () => {
        const error = parseApiError(401, { error: { code: 'unauthorized', message: 'Sign in' } })
        expect(error.code).toBe('unauthorized')
    })
    it('falls back to request_failed for unknown shapes', () => {
        expect(parseApiError(500, null).code).toBe('request_failed')
        expect(parseApiError(500, 'nope').code).toBe('request_failed')
    })
})

describe('unwrap', () => {
    it('returns data and throws typed errors', () => {
        expect(unwrap({ data: { ok: true }, error: null, status: 200 })).toEqual({ ok: true })
        expect(() =>
            unwrap({ data: null, error: { error: { code: 'x', message: 'y' } }, status: 409 })
        ).toThrow(MobileApiError)
    })
})

describe('checkServer', () => {
    it('accepts a Postdot version response', async () => {
        const fetcher = async () =>
            new Response(JSON.stringify({ version: '0.4.0', revision: 'abc' }), { status: 200 })
        await expect(checkServer('https://example.com', fetcher)).resolves.toEqual({
            ok: true,
            version: '0.4.0',
            revision: 'abc',
        })
    })
    it('reports unreachable when fetch throws', async () => {
        const fetcher = async () => {
            throw new Error('network down')
        }
        await expect(checkServer('https://example.com', fetcher)).resolves.toEqual({
            ok: false,
            reason: 'unreachable',
        })
    })
    it('reports not_postdot for other services and bad bodies', async () => {
        const notFound = async () => new Response('nope', { status: 404 })
        await expect(checkServer('https://example.com', notFound)).resolves.toEqual({
            ok: false,
            reason: 'not_postdot',
        })
        const badShape = async () =>
            new Response(JSON.stringify({ hello: 'world' }), { status: 200 })
        await expect(checkServer('https://example.com', badShape)).resolves.toEqual({
            ok: false,
            reason: 'not_postdot',
        })
    })
})

describe('signInWithEmail', () => {
    it('returns the session cookie when the platform exposes it', async () => {
        const fetcher = async () =>
            ({
                ok: true,
                status: 200,
                headers: headersWith(['postdot.session_token=tok; Path=/']),
                json: async () => ({ user: { email: 'owner@example.com' } }),
            }) as unknown as Response
        await expect(
            signInWithEmail('https://example.com', 'owner@example.com', 'password-123', fetcher)
        ).resolves.toEqual({ cookie: 'postdot.session_token=tok', email: 'owner@example.com' })
    })
    it('fails with cookie_unavailable when no cookie is exposed', async () => {
        const fetcher = async () =>
            ({
                ok: true,
                status: 200,
                headers: headersWith([]),
                json: async () => ({ user: { email: 'owner@example.com' } }),
            }) as unknown as Response
        await expect(
            signInWithEmail('https://example.com', 'owner@example.com', 'password-123', fetcher)
        ).rejects.toMatchObject({ code: 'cookie_unavailable' })
    })
    it('surfaces the server error on bad credentials', async () => {
        const fetcher = async () =>
            new Response(
                JSON.stringify({ error: { code: 'invalid', message: 'Bad credentials' } }),
                {
                    status: 401,
                }
            )
        await expect(
            signInWithEmail('https://example.com', 'owner@example.com', 'wrong', fetcher)
        ).rejects.toMatchObject({ status: 401 })
    })
})
