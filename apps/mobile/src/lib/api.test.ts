import { describe, expect, it } from 'bun:test'

import type { PostdotClient } from '@postdot/client'

import {
    assertUploadAllowed,
    AuthenticationError,
    CadenceConflictError,
    checkServer,
    classifyConnectionError,
    extractSessionCookie,
    fetchWithTimeout,
    isAuthenticationError,
    isTimeoutError,
    listAllPublications,
    listPublicationsPage,
    MobileApiError,
    parseApiError,
    publicationForIntent,
    signInWithEmail,
    unwrap,
    validateApiKey,
    type UploadPolicy,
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
    it('maps a plain 401 body to an authentication error', () => {
        const error = parseApiError(401, { error: { code: 'unauthorized', message: 'Sign in' } })
        expect(error).toBeInstanceOf(AuthenticationError)
        expect(error.status).toBe(401)
        expect(error.code).toBe('authentication_required')
        expect(isAuthenticationError(error)).toBe(true)
    })
    it('falls back to request_failed for unknown shapes', () => {
        expect(parseApiError(500, null).code).toBe('request_failed')
        expect(parseApiError(500, 'nope').code).toBe('request_failed')
    })
})

describe('request timeouts', () => {
    const hangingFetcher = (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
            const fail = () => {
                const error = new Error('aborted')
                error.name = 'AbortError'
                reject(error)
            }
            // A signal aborted before the fetcher runs never fires a later
            // abort event, so check the current state first.
            if (init?.signal?.aborted) {
                fail()
                return
            }
            init?.signal?.addEventListener('abort', fail)
        })
    it('turns a deadline abort into a distinct timeout error', async () => {
        await expect(
            fetchWithTimeout(hangingFetcher, 'https://example.com', undefined, 5)
        ).rejects.toMatchObject({ code: 'timeout', status: 0 })
        try {
            await fetchWithTimeout(hangingFetcher, 'https://example.com', undefined, 5)
        } catch (error) {
            expect(isTimeoutError(error)).toBe(true)
            expect(classifyConnectionError(error)).toBe('timeout')
        }
    })
    it('passes a caller abort through without relabelling it as a timeout', async () => {
        const caller = new AbortController()
        caller.abort()
        await expect(
            fetchWithTimeout(
                hangingFetcher,
                'https://example.com',
                { signal: caller.signal },
                60_000
            )
        ).rejects.toMatchObject({ name: 'AbortError' })
    })
    it('returns responses that beat the deadline', async () => {
        const fetcher = async () => new Response('{}', { status: 200 })
        const response = await fetchWithTimeout(fetcher, 'https://example.com', undefined, 60_000)
        expect(response.status).toBe(200)
    })
    it('classifies abort failures as timeouts', () => {
        const aborted = new Error('aborted')
        aborted.name = 'AbortError'
        expect(classifyConnectionError(aborted)).toBe('timeout')
    })
    it('preserves a timeout error through unwrap', () => {
        expect(() =>
            unwrap({
                data: null,
                error: new MobileApiError(0, 'timeout', ''),
                status: 0,
            })
        ).toThrow(MobileApiError)
        try {
            unwrap({ data: null, error: new MobileApiError(0, 'timeout', ''), status: 0 })
        } catch (error) {
            expect(isTimeoutError(error)).toBe(true)
        }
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

describe('validateApiKey', () => {
    it('accepts a key the server answers 200', async () => {
        const fetcher = async () => new Response('{}', { status: 200 })
        await expect(validateApiKey('https://example.com', 'key-1', fetcher)).resolves.toBe('ok')
    })
    it('marks 401 and 403 as rejected so stale secrets clear', async () => {
        const unauthorized = async () => new Response('{}', { status: 401 })
        const forbidden = async () => new Response('{}', { status: 403 })
        await expect(validateApiKey('https://example.com', 'old', unauthorized)).resolves.toBe(
            'rejected'
        )
        await expect(validateApiKey('https://example.com', 'old', forbidden)).resolves.toBe(
            'rejected'
        )
    })
    it('keeps the connection when the server cannot be reached', async () => {
        const fetcher = async () => {
            throw new TypeError('Network request failed')
        }
        await expect(validateApiKey('https://example.com', 'key-1', fetcher)).resolves.toBe(
            'unreachable'
        )
    })
})

describe('publicationForIntent', () => {
    it('publishes now as automatic with an immediate schedule', () => {
        expect(publicationForIntent({ kind: 'now' }, 1_700_000_000_000)).toEqual({
            deliveryMode: 'automatic',
            scheduledAt: 1_700_000_000_000,
        })
    })
    it('keeps scheduled creation manual at the chosen time', () => {
        expect(publicationForIntent({ kind: 'later', scheduledAt: 42 })).toEqual({
            deliveryMode: 'manual',
            scheduledAt: 42,
        })
    })
    it('saves drafts with no schedule', () => {
        expect(publicationForIntent({ kind: 'draft' })).toEqual({
            deliveryMode: 'manual',
            scheduledAt: null,
        })
    })
})

describe('cadence conflicts', () => {
    it('parses confirmation and warnings into a typed error', () => {
        const error = parseApiError(409, {
            value: {
                error: {
                    code: 'cadence_conflict',
                    message: 'Daily maximum reached',
                    confirmation: 'confirm-token',
                    warnings: [
                        {
                            channelId: 'c1',
                            rule: 'daily_max',
                            period: '2026-12-10',
                            maximum: 2,
                            count: 2,
                        },
                    ],
                },
            },
        })
        expect(error).toBeInstanceOf(CadenceConflictError)
        if (!(error instanceof CadenceConflictError)) return
        expect(error.confirmation).toBe('confirm-token')
        expect(error.warnings).toHaveLength(1)
        expect(error.warnings[0]).toMatchObject({ rule: 'daily_max', maximum: 2 })
    })
})

describe('connection error classification', () => {
    it('separates TLS failures from plain network failures', () => {
        expect(classifyConnectionError(new TypeError('SSL handshake failed'))).toBe('tls')
        expect(classifyConnectionError(new TypeError('Certificate expired'))).toBe('tls')
        expect(classifyConnectionError(new TypeError('Network request failed'))).toBe('network')
    })
    it('reports a TLS reason from the server check', async () => {
        const fetcher = async () => {
            throw new TypeError('ssl handshake failure')
        }
        await expect(checkServer('https://example.com', fetcher)).resolves.toEqual({
            ok: false,
            reason: 'tls',
        })
    })
})

describe('upload policy enforcement', () => {
    const policy: UploadPolicy = { allowedContentTypes: ['image/*'], maxFileSize: 1024 }
    it('accepts an allowed type within the size limit', () => {
        expect(() =>
            assertUploadAllowed({ fileName: 'a.jpg', mimeType: 'image/jpeg', size: 1024 }, policy)
        ).not.toThrow()
    })
    it('rejects oversized files', () => {
        expect(() =>
            assertUploadAllowed({ fileName: 'a.jpg', mimeType: 'image/jpeg', size: 2048 }, policy)
        ).toThrow(MobileApiError)
        try {
            assertUploadAllowed({ fileName: 'a.jpg', mimeType: 'image/jpeg', size: 2048 }, policy)
        } catch (error) {
            expect(error).toMatchObject({ code: 'file_too_large' })
        }
    })
    it('rejects types outside the policy, including unknown types', () => {
        expect(() =>
            assertUploadAllowed({ fileName: 'a.mp4', mimeType: 'video/mp4', size: 10 }, policy)
        ).toThrow(MobileApiError)
        expect(() =>
            assertUploadAllowed({ fileName: 'a.jpg', mimeType: null, size: 10 }, policy)
        ).toThrow(MobileApiError)
    })
})

describe('listAllPublications pagination', () => {
    it('follows cursors and forwards range and sort query', async () => {
        const calls: unknown[] = []
        const publication = { id: 'pub-1' }
        const client = {
            api: {
                projects: () => ({
                    publications: {
                        get: async (args: unknown) => {
                            calls.push(args)
                            const query = (args as { query?: { cursor?: string } }).query
                            return {
                                data:
                                    query?.cursor === undefined
                                        ? { publications: [publication], nextCursor: 'cur-1' }
                                        : { publications: [{ id: 'pub-2' }], nextCursor: null },
                                error: null,
                                status: 200,
                            }
                        },
                    },
                }),
            },
        } as unknown as PostdotClient
        const all = await listAllPublications(client, 'project-1', {
            limit: 1,
            sort: 'scheduled_asc',
            from: 100,
            to: 200,
        })
        expect(all.map(item => item.id)).toEqual(['pub-1', 'pub-2'])
        expect(calls).toEqual([
            { query: { limit: 1, sort: 'scheduled_asc', from: 100, to: 200 } },
            { query: { limit: 1, sort: 'scheduled_asc', from: 100, to: 200, cursor: 'cur-1' } },
        ])
        const single = await listPublicationsPage(client, 'project-1', { limit: 1 })
        expect(single.nextCursor).toBe('cur-1')
        expect(single.publications.map(item => item.id)).toEqual(['pub-1'])
    })
})
