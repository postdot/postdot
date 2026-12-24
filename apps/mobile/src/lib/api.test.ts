import { describe, expect, it } from 'bun:test'

import { createPostdotClient, type PostdotClient } from '@postdot/client'

import {
    assertUploadAllowed,
    AuthenticationError,
    CadenceConflictError,
    cancelPublication,
    channelImageSource,
    channelImageUrl,
    checkServer,
    classifyConnectionError,
    createIdea,
    createMobileClient,
    createTimedFetcher,
    extractSessionCookie,
    fetchWithTimeout,
    getPublicationEditor,
    isAuthenticationError,
    isCadenceConflict,
    isInsufficientApiKeyError,
    isSelfApprovalForbidden,
    isTimeoutError,
    isUnanswered,
    lifecycleErrorKind,
    listAllPublications,
    listPublicationsPage,
    mediaThumbnailSource,
    MobileApiError,
    parseApiError,
    publishedUrlDecision,
    publicationForIntent,
    publishManualPublication,
    REQUEST_TIMEOUT_MS,
    reschedulePublication,
    retryPublication,
    signInWithCode,
    signInWithEmail,
    signOut,
    undoManualPublication,
    unwrap,
    uploadPickedMedia,
    withUploadTimeout,
    type NativeUploadFileSystem,
    type UploadPolicy,
} from './api'
import { base64ToBytes, bytesToBase64 } from './media-metadata'
import { queryCache, queryKeys } from './query-cache'

function mediaClient(
    reserved: unknown[],
    policy: UploadPolicy = { allowedContentTypes: ['image/*', 'video/*'], maxFileSize: 1024 }
): PostdotClient {
    const uploads = Object.assign(
        (_args: unknown) => ({
            finalize: {
                post: async () => ({
                    data: { media: { asset: { id: 'asset-1' } } },
                    error: null,
                    status: 200,
                }),
            },
        }),
        {
            post: async (body: unknown) => {
                reserved.push(body)
                return { data: { upload: { intentId: 'intent-1' } }, error: null, status: 200 }
            },
        }
    )
    return {
        api: {
            projects: () => ({
                media: {
                    'upload-policy': {
                        get: async () => ({ data: policy, error: null, status: 200 }),
                    },
                    uploads,
                },
            }),
        },
    } as unknown as PostdotClient
}

function headersWith(cookies: readonly string[], getValue: string | null = null): Headers {
    return {
        get: (name: string) => (name.toLowerCase() === 'set-cookie' ? getValue : null),
        getSetCookie: () => [...cookies],
    } as unknown as Headers
}

/**
 * Watch the request deadline instead of waiting twenty seconds for it: record
 * which timers are armed and released, and optionally fire it at once so a body
 * that stalls under the deadline is provable in a test.
 */
function watchRequestDeadlines({ fireAtOnce = false } = {}): {
    readonly armed: readonly unknown[]
    readonly released: readonly unknown[]
    readonly restore: () => void
} {
    const originalSetTimeout = globalThis.setTimeout
    const originalClearTimeout = globalThis.clearTimeout
    const armed: unknown[] = []
    const released: unknown[] = []
    const patchedSetTimeout = (handler: never, delay?: number, ...rest: never[]): unknown => {
        const id = originalSetTimeout(
            handler,
            delay === REQUEST_TIMEOUT_MS && fireAtOnce ? 0 : delay,
            ...rest
        )
        if (delay === REQUEST_TIMEOUT_MS) armed.push(id)
        return id
    }
    const patchedClearTimeout = (id?: never): void => {
        released.push(id)
        originalClearTimeout(id)
    }
    globalThis.setTimeout = patchedSetTimeout as unknown as typeof setTimeout
    globalThis.clearTimeout = patchedClearTimeout as unknown as typeof clearTimeout
    return {
        armed,
        released,
        restore() {
            globalThis.setTimeout = originalSetTimeout
            globalThis.clearTimeout = originalClearTimeout
        },
    }
}

/** A fetcher whose response headers arrive but whose body never does. */
function stallingBodyFetcher(init?: { readonly ok?: boolean; readonly status?: number }) {
    return (_input: string | URL | Request, requestInit?: RequestInit) =>
        Promise.resolve({
            ok: init?.ok ?? true,
            status: init?.status ?? 200,
            headers: headersWith([]),
            json: () =>
                new Promise((_resolve, reject) => {
                    const fail = () => {
                        const error = new Error('aborted')
                        error.name = 'AbortError'
                        reject(error)
                    }
                    if (requestInit?.signal?.aborted) {
                        fail()
                        return
                    }
                    requestInit?.signal?.addEventListener?.('abort', fail)
                }),
        } as unknown as Response)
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

describe('isUnanswered', () => {
    it('reads a request that never reached the server as no answer', async () => {
        const client = createMobileClient(
            'https://postdot.test',
            { kind: 'apiKey', token: 'k' },
            () => Promise.reject(new TypeError('Network request failed'))
        )
        const failure = await createIdea(client, 'project', 'An idea').catch(error => error)
        expect(isUnanswered(failure)).toBe(true)
    })
    it('reads a refusal as an answer', () => {
        expect(isUnanswered(new MobileApiError(422, 'invalid', ''))).toBe(false)
        expect(isUnanswered(new MobileApiError(401, 'authentication_required', ''))).toBe(false)
    })
})

describe('isInsufficientApiKeyError', () => {
    it('matches only the capability 403, not a project-role 403', () => {
        expect(
            isInsufficientApiKeyError(
                new MobileApiError(403, 'insufficient_api_key_permissions', '')
            )
        ).toBe(true)
        expect(isInsufficientApiKeyError(new MobileApiError(403, 'forbidden', ''))).toBe(false)
        expect(
            isInsufficientApiKeyError(
                new MobileApiError(401, 'insufficient_api_key_permissions', '')
            )
        ).toBe(false)
        expect(isInsufficientApiKeyError(new Error('boom'))).toBe(false)
    })
})

describe('isSelfApprovalForbidden', () => {
    it('matches only the self-approval 403, through the parsed server code', () => {
        expect(
            isSelfApprovalForbidden(new MobileApiError(403, 'self_approval_forbidden', ''))
        ).toBe(true)
        expect(
            isSelfApprovalForbidden(
                parseApiError(403, { error: { code: 'self_approval_forbidden', message: 'no' } })
            )
        ).toBe(true)
        expect(isSelfApprovalForbidden(new MobileApiError(403, 'forbidden', ''))).toBe(false)
        expect(
            isSelfApprovalForbidden(new MobileApiError(409, 'self_approval_forbidden', ''))
        ).toBe(false)
        expect(isSelfApprovalForbidden(new Error('boom'))).toBe(false)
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
    it('reports a stalled version body as a timeout, not as another service', async () => {
        const deadlines = watchRequestDeadlines({ fireAtOnce: true })
        try {
            await expect(
                checkServer('https://example.com', stallingBodyFetcher())
            ).resolves.toEqual({ ok: false, reason: 'timeout' })
        } finally {
            deadlines.restore()
        }
    })
    it('releases its deadline on every answer that never reads the body', async () => {
        const deadlines = watchRequestDeadlines()
        try {
            const other = async () => new Response('nope', { status: 404 })
            await checkServer('https://example.com', other)
            await checkServer(
                'https://example.com',
                async () => new Response(JSON.stringify({ version: '0.4.0' }), { status: 200 })
            )
            expect(deadlines.armed.length).toBeGreaterThan(0)
            for (const id of deadlines.armed) expect(deadlines.released).toContain(id)
        } finally {
            deadlines.restore()
        }
    })
})

describe('a write the server accepted', () => {
    const answering = (status: number) => async () =>
        new Response(JSON.stringify({ id: 'x' }), {
            status,
            headers: { 'content-type': 'application/json' },
        })
    const sent = async (method: string, path: string, status = 200) => {
        const told: string[] = []
        const stop = queryCache.subscribe(prefix => told.push(prefix))
        queryCache.set(queryKeys.ideas('p1'), ['old'])
        told.length = 0
        await createTimedFetcher(answering(status))(`https://example.com${path}`, { method })
        await Bun.sleep(90)
        stop()
        return { told, fresh: queryCache.isFresh(queryKeys.ideas('p1')) }
    }

    it('has the lists of its project read again, whoever asked for it', async () => {
        expect(await sent('POST', '/api/projects/p1/posts')).toEqual({
            told: [queryKeys.project('p1')],
            fresh: false,
        })
    })

    it('leaves them alone for a read, a refusal, or another project', async () => {
        const untouched = { told: [], fresh: true }
        expect(await sent('GET', '/api/projects/p1/posts')).toEqual(untouched)
        expect(await sent('POST', '/api/projects/p1/posts', 409)).toEqual(untouched)
        expect((await sent('POST', '/api/projects/p2/posts')).fresh).toBe(true)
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
    it('asks for the code of an account that has a second factor', async () => {
        const sent: { url: string; cookie?: string; origin?: string; body: unknown }[] = []
        const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input)
            const { cookie, origin } = init!.headers as Record<string, string>
            sent.push({ url, cookie, origin, body: JSON.parse(String(init!.body)) })
            const first = url.endsWith('/sign-in/email')
            return {
                ok: true,
                status: 200,
                headers: headersWith([
                    first
                        ? '__Secure-better-auth.two_factor=step; Path=/; HttpOnly'
                        : '__Secure-better-auth.session_token=tok; Path=/; HttpOnly',
                ]),
                json: async () =>
                    first
                        ? { twoFactorRedirect: true, twoFactorMethods: ['totp'] }
                        : { user: { email: 'owner@example.com' } },
            } as unknown as Response
        }
        const server = 'https://example.com'
        const started = await signInWithEmail(server, 'owner@example.com', 'password', fetcher)
        expect(started).toEqual({
            codeNeeded: true,
            cookie: '__Secure-better-auth.two_factor=step',
        })
        if (!('codeNeeded' in started)) throw new Error('unreachable')
        await expect(
            signInWithCode(server, started, ' 123456 ', 'app', 'owner@example.com', fetcher)
        ).resolves.toEqual({
            cookie: '__Secure-better-auth.session_token=tok',
            email: 'owner@example.com',
        })
        expect(sent[1]).toEqual({
            url: `${server}/api/auth/two-factor/verify-totp`,
            cookie: started.cookie,
            // Without it the server refuses the cookie before it looks at the code.
            origin: server,
            body: { code: '123456' },
        })
        const expired = async () =>
            Response.json(
                { code: 'INVALID_TWO_FACTOR_COOKIE', message: 'Invalid two factor cookie' },
                { status: 401 }
            )
        await expect(
            signInWithCode(server, started, '123456', 'app', 'owner@example.com', expired)
        ).rejects.toMatchObject({ code: 'sign_in_expired' })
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
    it('keeps a stalled session body a timeout instead of a broken answer', async () => {
        const deadlines = watchRequestDeadlines({ fireAtOnce: true })
        try {
            await expect(
                signInWithEmail(
                    'https://example.com',
                    'owner@example.com',
                    'password-123',
                    stallingBodyFetcher()
                )
            ).rejects.toMatchObject({ code: 'timeout' })
        } finally {
            deadlines.restore()
        }
    })
})

describe('signOut', () => {
    it('releases the body deadline it never reads, so no timer outlives the call', async () => {
        const deadlines = watchRequestDeadlines()
        try {
            await signOut('https://example.com', { kind: 'apiKey', token: 'key-1' }, async () => {
                return new Response(null, { status: 204 })
            })
            expect(deadlines.armed.length).toBe(1)
            for (const id of deadlines.armed) expect(deadlines.released).toContain(id)
        } finally {
            deadlines.restore()
        }
    })
    it('swallows the failure: the caller drops the credential either way', async () => {
        const fetcher = async () => {
            throw new TypeError('Network request failed')
        }
        await expect(
            signOut('https://example.com', { kind: 'cookie', cookie: 'a=b' }, fetcher)
        ).resolves.toBeUndefined()
    })
})

describe('withUploadTimeout', () => {
    it('reports the timeout when the uploader cannot answer in time', async () => {
        const stuck = new Promise<never>(() => undefined)
        const failure = await withUploadTimeout(stuck, 5).catch((caught: unknown) => caught)
        expect(isTimeoutError(failure)).toBe(true)
    })
    it('absorbs an upload that rejects after the deadline already won', async () => {
        const rejections: unknown[] = []
        const onRejection = (reason: unknown) => rejections.push(reason)
        process.on('unhandledRejection', onRejection)
        try {
            let failUpload: ((error: unknown) => void) | null = null
            const upload = new Promise<never>((_resolve, reject) => {
                failUpload = reject
            })
            const failure = await withUploadTimeout(upload, 5).catch((caught: unknown) => caught)
            expect(isTimeoutError(failure)).toBe(true)
            // The native uploader cannot be aborted, so it settles after the race.
            const lateFail = failUpload as ((error: unknown) => void) | null
            lateFail?.(new Error('native upload failed after the deadline'))
            await new Promise(resolve => setTimeout(resolve, 20))
            expect(rejections).toEqual([])
        } finally {
            process.off('unhandledRejection', onRejection)
        }
    })
})

describe('publicationForIntent', () => {
    it('lets the server say when now is', () => {
        expect(publicationForIntent({ kind: 'now' }, 'automatic')).toEqual({
            deliveryMode: 'automatic',
            scheduledAt: null,
            publishNow: true,
        })
    })
    it('publishes later the way the channel publishes', () => {
        for (const delivery of ['automatic', 'manual'] as const)
            expect(publicationForIntent({ kind: 'later', scheduledAt: 42 }, delivery)).toEqual({
                deliveryMode: delivery,
                scheduledAt: 42,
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
    it('follows cursors, forwards range and sort query, and skips the summary counts', async () => {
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
            {
                query: {
                    limit: 1,
                    sort: 'scheduled_asc',
                    from: 100,
                    to: 200,
                    includeSummary: false,
                },
            },
            {
                query: {
                    limit: 1,
                    sort: 'scheduled_asc',
                    from: 100,
                    to: 200,
                    includeSummary: false,
                    cursor: 'cur-1',
                },
            },
        ])
        const single = await listPublicationsPage(client, 'project-1', { limit: 1 })
        expect(single.nextCursor).toBe('cur-1')
        expect(single.publications.map(item => item.id)).toEqual(['pub-1'])
    })
})

describe('read cancellation', () => {
    it('carries the caller signal down to the transport', async () => {
        let transportSignal: AbortSignal | undefined
        let markStarted: () => void = () => {}
        const started = new Promise<void>(resolve => {
            markStarted = resolve
        })
        const client = createMobileClient(
            'https://example.com',
            { kind: 'apiKey', token: 'key-1' },
            async (_input, init) => {
                transportSignal = init?.signal ?? undefined
                markStarted()
                return new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        const error = new Error('aborted')
                        error.name = 'AbortError'
                        reject(error)
                    })
                })
            }
        )
        const controller = new AbortController()
        const pending = listPublicationsPage(client, 'project-1', { signal: controller.signal })
        await started
        controller.abort()
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(transportSignal?.aborted).toBe(true)
    })
})

describe('publishedUrlDecision', () => {
    it('records only complete http and https addresses, trimmed', () => {
        expect(publishedUrlDecision('http://example.com/post')).toEqual({
            externalUrl: 'http://example.com/post',
            kind: 'record',
        })
        expect(publishedUrlDecision('  https://example.com/p/1  ')).toEqual({
            externalUrl: 'https://example.com/p/1',
            kind: 'record',
        })
        expect(publishedUrlDecision('')).toEqual({ externalUrl: undefined, kind: 'record' })
        expect(publishedUrlDecision('   ')).toEqual({ externalUrl: undefined, kind: 'record' })
        expect(publishedUrlDecision(undefined)).toEqual({ externalUrl: undefined, kind: 'record' })
    })
    it('refuses bare hosts and other schemes instead of repairing them', () => {
        // #471/#490: `not-a-url` and bare hosts such as `example.test/post`
        // refuse under the shared rule; prepending a scheme would smuggle
        // them past the server check as a link that opens nothing.
        expect(publishedUrlDecision('not-a-url')).toEqual({ kind: 'refuse' })
        expect(publishedUrlDecision('example.com/post/1')).toEqual({ kind: 'refuse' })
        expect(publishedUrlDecision('example.com:8080/post')).toEqual({ kind: 'refuse' })
        expect(publishedUrlDecision('ftp://example.com/file')).toEqual({ kind: 'refuse' })
        expect(publishedUrlDecision('javascript:alert(1)')).toEqual({ kind: 'refuse' })
        expect(publishedUrlDecision('mailto:a@example.com')).toEqual({ kind: 'refuse' })
        expect(publishedUrlDecision('not a url')).toEqual({ kind: 'refuse' })
    })
})

describe('lifecycleErrorKind', () => {
    it('maps 403 to forbidden and 404 or 409 to changed', () => {
        expect(lifecycleErrorKind(new MobileApiError(403, 'forbidden', ''))).toBe('forbidden')
        expect(lifecycleErrorKind(new MobileApiError(404, 'not_found', ''))).toBe('changed')
        expect(lifecycleErrorKind(new MobileApiError(409, 'conflict', ''))).toBe('changed')
    })
    it('keeps timeouts, invalid urls, and generic failures distinct', () => {
        expect(lifecycleErrorKind(new MobileApiError(0, 'timeout', ''))).toBe('timeout')
        expect(lifecycleErrorKind(new MobileApiError(0, 'invalid_published_url', ''))).toBe(
            'invalidUrl'
        )
        expect(lifecycleErrorKind(new MobileApiError(500, 'request_failed', ''))).toBe('failed')
        expect(lifecycleErrorKind(new Error('boom'))).toBe('failed')
    })
})

describe('publication sheet helpers', () => {
    function recordingClient(retryResult?: unknown) {
        const calls: { readonly name: string; readonly body?: unknown }[] = []
        const record = (name: string) => async (body?: unknown) => {
            calls.push(body === undefined ? { name } : { name, body })
            return { data: { publication: { id: 'pub-1' } }, error: null, status: 200 }
        }
        const publicationRoute = {
            editor: {
                get: async () => {
                    calls.push({ name: 'editor.get' })
                    return { data: { editor: { id: 'editor-1' } }, error: null, status: 200 }
                },
            },
            publish: { post: record('publish.post'), undo: { post: record('publish.undo.post') } },
            retry: {
                post: async (body?: unknown) => {
                    calls.push(
                        body === undefined ? { name: 'retry.post' } : { name: 'retry.post', body }
                    )
                    return (
                        retryResult ?? {
                            data: { publication: { id: 'pub-1' } },
                            error: null,
                            status: 200,
                        }
                    )
                },
            },
        }
        const publications = Object.assign((_args: unknown) => publicationRoute, {
            schedule: { patch: record('schedule.patch') },
            cancel: { patch: record('cancel.patch') },
        })
        const client = {
            api: { projects: (_args: unknown) => ({ publications }) },
        } as unknown as PostdotClient
        return { client, calls }
    }

    it('reads the editor state and sends lifecycle bodies', async () => {
        const { client, calls } = recordingClient()
        expect((await getPublicationEditor(client, 'project-1', 'pub-1')) as unknown).toEqual({
            id: 'editor-1',
        })
        await publishManualPublication(client, 'project-1', 'pub-1', '  https://example.com/p/1  ')
        await publishManualPublication(client, 'project-1', 'pub-1', '   ')
        await undoManualPublication(client, 'project-1', 'pub-1')
        await retryPublication(client, 'project-1', 'pub-1')
        await retryPublication(client, 'project-1', 'pub-1', 'c'.repeat(64))
        await reschedulePublication(client, 'project-1', 'pub-1', 123_456)
        await cancelPublication(client, 'project-1', 'pub-1')
        expect(calls).toEqual([
            { name: 'editor.get' },
            { name: 'publish.post', body: { externalUrl: 'https://example.com/p/1' } },
            { name: 'publish.post', body: {} },
            { name: 'publish.undo.post' },
            { name: 'retry.post', body: {} },
            { name: 'retry.post', body: { cadenceConfirmation: 'c'.repeat(64) } },
            {
                name: 'schedule.patch',
                body: { publicationIds: ['pub-1'], scheduledAt: 123_456 },
            },
            { name: 'cancel.patch', body: { publicationIds: ['pub-1'] } },
        ])
    })

    it('refuses a bare host or non-http link before sending anything', async () => {
        const { client, calls } = recordingClient()
        for (const typed of ['not-a-url', 'example.com/post/1', 'ftp://example.com/file']) {
            const failure = await publishManualPublication(
                client,
                'project-1',
                'pub-1',
                typed
            ).catch((caught: unknown) => caught)
            expect(failure).toMatchObject({ code: 'invalid_published_url' })
        }
        expect(calls).toEqual([])
    })

    it('surfaces a cadence conflict from retry for confirmation', async () => {
        const confirmation = 'd'.repeat(64)
        const { client } = recordingClient({
            data: null,
            error: {
                value: {
                    error: {
                        code: 'cadence_conflict',
                        message: 'Conflict',
                        confirmation,
                        warnings: [
                            {
                                channelId: 'channel-1',
                                rule: 'daily_max',
                                period: '2026-12-12',
                                maximum: 1,
                                count: 1,
                            },
                        ],
                    },
                },
            },
            status: 409,
        })
        const failure = await retryPublication(client, 'project-1', 'pub-1').catch(
            (caught: unknown) => caught
        )
        expect(isCadenceConflict(failure)).toBe(true)
        expect(failure).toMatchObject({ confirmation })
    })

    it('builds authenticated thumbnail sources for cookie and API key sessions', () => {
        expect(
            mediaThumbnailSource(
                'https://postdot.example.com',
                { kind: 'cookie', cookie: 'postdot.session_token=abc' },
                'project 1',
                'asset/1'
            )
        ).toEqual({
            uri: 'https://postdot.example.com/api/projects/project%201/media/asset%2F1/content?variant=thumbnail',
            headers: { cookie: 'postdot.session_token=abc' },
        })
        expect(
            mediaThumbnailSource(
                'https://postdot.example.com',
                { kind: 'apiKey', token: 'key-1' },
                'project-1',
                'asset-1'
            ).headers
        ).toEqual({ authorization: 'Bearer key-1' })
    })
})

describe('uploadPickedMedia', () => {
    const webFetcher = async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === 'PUT') return new Response(null, { status: 204 })
        return new Response(new Blob(['abc'], { type: 'video/mp4' }), { status: 200 })
    }

    it('reserves, uploads and finalizes a picked video and returns the asset id', async () => {
        const reserved: unknown[] = []
        const client = mediaClient(reserved)
        const assetId = await uploadPickedMedia(
            'https://postdot.example.com',
            client,
            { kind: 'apiKey', token: 'key-1' },
            'project-1',
            {
                uri: 'https://picker.example/clip.mp4',
                fileName: 'clip.mp4',
                mimeType: 'video/mp4',
                mediaType: 'video',
                size: 3,
            },
            webFetcher
        )
        expect(assetId).toBe('asset-1')
        expect(reserved).toEqual([
            { originalFilename: 'clip.mp4', contentType: 'video/mp4', expectedSize: 3 },
        ])
    })

    it('refuses an oversized file before reserving an upload', async () => {
        const reserved: unknown[] = []
        const client = mediaClient(reserved)
        const failure = await uploadPickedMedia(
            'https://postdot.example.com',
            client,
            { kind: 'apiKey', token: 'key-1' },
            'project-1',
            {
                uri: 'https://picker.example/big.jpg',
                fileName: 'big.jpg',
                mimeType: 'image/jpeg',
                size: 4096,
            },
            webFetcher
        ).catch((caught: unknown) => caught)
        expect(failure).toMatchObject({ code: 'file_too_large' })
        expect(reserved).toEqual([])
    })
})

const JPEG_WITH_GPS = (() => {
    const exif = [...'Exif\u0000\u0000GPSLatitude=51.5N,0.12W'].map(character =>
        character.charCodeAt(0)
    )
    const length = exif.length + 2
    return new Uint8Array([
        0xff,
        0xd8,
        0xff,
        0xe1,
        (length >> 8) & 0xff,
        length & 0xff,
        ...exif,
        0xff,
        0xda,
        0x00,
        0x04,
        0x01,
        0x00,
        0x11,
        0x22,
        0xff,
        0xd9,
    ])
})()

function readable(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes)
}

describe('upload privacy metadata', () => {
    it('strips the place the photo was taken before the bytes are sent', async () => {
        const reserved: unknown[] = []
        const seen = { body: null as Uint8Array | null }
        const fetcher = async (_input: string | URL | Request, init?: RequestInit) => {
            if (init?.method === 'PUT') {
                seen.body = new Uint8Array(await (init.body as Blob).arrayBuffer())
                return new Response(null, { status: 204 })
            }
            return new Response(JPEG_WITH_GPS, { status: 200 })
        }
        const assetId = await uploadPickedMedia(
            'https://postdot.example.com',
            mediaClient(reserved),
            { kind: 'apiKey', token: 'key-1' },
            'project-1',
            {
                uri: 'https://picker.example/photo.jpg',
                fileName: 'photo.jpg',
                mimeType: 'image/jpeg',
                mediaType: 'image',
                size: JPEG_WITH_GPS.byteLength,
            },
            fetcher
        )
        expect(assetId).toBe('asset-1')
        const sent = seen.body as Uint8Array | null
        expect(sent).not.toBeNull()
        expect(readable(sent as Uint8Array)).not.toContain('GPSLatitude')
        // The pixels the person chose are untouched: only the metadata segment went.
        expect([...(sent as Uint8Array).subarray(-4)]).toEqual([0x11, 0x22, 0xff, 0xd9])
        expect(reserved).toEqual([
            {
                originalFilename: 'photo.jpg',
                contentType: 'image/jpeg',
                expectedSize: (sent as Uint8Array).byteLength,
            },
        ])
    })

    it('uploads a stripped copy on the device and removes it afterwards', async () => {
        const reserved: unknown[] = []
        const original = 'file:///photos/IMG_0001.jpg'
        const files = new Map<string, Uint8Array>([[original, JPEG_WITH_GPS]])
        const deleted: string[] = []
        const seen = {
            uri: '',
            url: '',
            options: null as {
                headers?: Record<string, string>
                uploadType?: number
                httpMethod?: string
            } | null,
            body: null as Uint8Array | null,
        }
        const fileSystem: NativeUploadFileSystem = {
            cacheDirectory: 'file:///cache/',
            getInfoAsync: async uri => ({
                exists: files.has(uri),
                size: files.get(uri)?.byteLength,
            }),
            readAsStringAsync: async uri => {
                const bytes = files.get(uri)
                if (bytes === undefined) throw new Error(`no file at ${uri}`)
                return bytesToBase64(bytes)
            },
            writeAsStringAsync: async (uri, data) => {
                files.set(uri, base64ToBytes(data))
            },
            deleteAsync: async uri => {
                deleted.push(uri)
                files.delete(uri)
            },
            uploadAsync: async (url, uri, options) => {
                seen.uri = uri
                seen.url = url
                seen.options = options ?? null
                seen.body = files.get(uri) ?? null
                return { status: 200, body: '{}' }
            },
            FileSystemUploadType: { BINARY_CONTENT: 1 },
        }
        const assetId = await uploadPickedMedia(
            'https://postdot.example.com',
            mediaClient(reserved),
            { kind: 'apiKey', token: 'key-1' },
            'project-1',
            {
                uri: original,
                fileName: 'IMG_0001.jpg',
                mimeType: 'image/jpeg',
                mediaType: 'image',
            },
            fetch,
            fileSystem
        )
        expect(assetId).toBe('asset-1')
        // The bytes route is PUT-only on the server, and the legacy native
        // uploader defaults to POST: omitting httpMethod sent POST to a
        // route that does not exist, so every media post failed with a
        // 404 while the reservation sat reserved (QA F1). The URL is built
        // from the configured server, never from a server-returned one.
        expect(seen.url).toBe(
            'https://postdot.example.com/api/projects/project-1/media/uploads/intent-1'
        )
        expect(seen.options?.httpMethod).toBe('PUT')
        expect(seen.options?.uploadType).toBe(1)
        // The SDK 54 legacy option is `headers`; the pre-54 `httpHeaders`
        // key was dropped by the bridge, so the native uploader sent no
        // cookie and every upload was refused (QA F1, masked by the POST).
        expect(seen.options?.headers).toEqual({
            authorization: 'Bearer key-1',
            'content-type': 'image/jpeg',
        })
        expect(seen.uri.startsWith('file:///cache/postdot-upload-')).toBe(true)
        const sent = seen.body as Uint8Array | null
        expect(sent).not.toBeNull()
        expect(readable(sent as Uint8Array)).not.toContain('GPSLatitude')
        expect(reserved).toEqual([
            {
                originalFilename: 'IMG_0001.jpg',
                contentType: 'image/jpeg',
                expectedSize: (sent as Uint8Array).byteLength,
            },
        ])
        // The stripped copy does not stay behind in the cache directory.
        expect(deleted).toEqual([seen.uri])
        expect(files.has(seen.uri)).toBe(false)
        // The picked file itself is untouched, so a retry can read it again.
        expect(files.get(original)).toEqual(JPEG_WITH_GPS)
    })

    it('refuses an image whose metadata cannot be removed', async () => {
        const reserved: unknown[] = []
        const truncated = JPEG_WITH_GPS.subarray(0, 20)
        const fetcher = async () => new Response(truncated, { status: 200 })
        const failure = await uploadPickedMedia(
            'https://postdot.example.com',
            mediaClient(reserved),
            { kind: 'apiKey', token: 'key-1' },
            'project-1',
            {
                uri: 'https://picker.example/broken.jpg',
                fileName: 'broken.jpg',
                mimeType: 'image/jpeg',
                mediaType: 'image',
            },
            fetcher
        ).catch((caught: unknown) => caught)
        expect(failure).toBeInstanceOf(MobileApiError)
        expect((failure as MobileApiError).code).toBe('metadata_unstrippable')
        // Nothing was reserved, so no unstripped bytes can reach the server.
        expect(reserved).toEqual([])
    })
})

describe('a hung server cannot keep a screen spinning', () => {
    const hangingFetcher = (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
            const fail = () => {
                const error = new Error('aborted')
                error.name = 'AbortError'
                reject(error)
            }
            if (init?.signal?.aborted) {
                fail()
                return
            }
            init?.signal?.addEventListener?.('abort', fail)
        })

    it('reaches the caller of a typed read as a timeout it can show', async () => {
        const client = createPostdotClient('https://example.com', {
            fetcher: createTimedFetcher(hangingFetcher, 5),
        })
        const failure = await listPublicationsPage(client, 'project-1').catch(
            (caught: unknown) => caught
        )
        expect(failure).toBeInstanceOf(MobileApiError)
        expect(isTimeoutError(failure)).toBe(true)
        expect((failure as MobileApiError).code).toBe('timeout')
    })

    it('keeps the deadline over a body that never arrives', async () => {
        const stallingBody = (_input: string | URL | Request, init?: RequestInit) =>
            Promise.resolve({
                ok: true,
                status: 200,
                json: () =>
                    new Promise((_resolve, reject) => {
                        const fail = () => {
                            const error = new Error('aborted')
                            error.name = 'AbortError'
                            reject(error)
                        }
                        if (init?.signal?.aborted) {
                            fail()
                            return
                        }
                        init?.signal?.addEventListener?.('abort', fail)
                    }),
            } as unknown as Response)
        const response = await fetchWithTimeout(stallingBody, 'https://example.com', undefined, 5)
        const failure = await response.json().catch((caught: unknown) => caught)
        expect(isTimeoutError(failure)).toBe(true)
    })

    it('leaves a body that fails for its own reason alone', async () => {
        const brokenBody = () =>
            Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.reject(new SyntaxError('unexpected end of json')),
            } as unknown as Response)
        const response = await fetchWithTimeout(
            brokenBody,
            'https://example.com',
            undefined,
            60_000
        )
        await expect(response.json()).rejects.toThrow('unexpected end of json')
    })
})

describe('channelImageUrl and channelImageSource', () => {
    it('reads the identity image the API returns with a channel', () => {
        expect(channelImageUrl({ id: 'c1', imageUrl: '/api/identity-images/abc' })).toBe(
            '/api/identity-images/abc'
        )
        expect(channelImageUrl({ id: 'c1', imageUrl: null })).toBeNull()
        expect(channelImageUrl({ id: 'c1' })).toBeNull()
        expect(channelImageUrl(null)).toBeNull()
    })

    it('resolves a server-relative image against the installation with session headers', () => {
        expect(
            channelImageSource('/api/identity-images/abc', 'https://example.com', {
                kind: 'apiKey',
                token: 'secret',
            })
        ).toEqual({
            uri: 'https://example.com/api/identity-images/abc',
            headers: { authorization: 'Bearer secret' },
        })
        expect(
            channelImageSource('https://cdn.example.com/a.png', 'https://example.com', {
                kind: 'cookie',
                cookie: 'postdot.session=xyz',
            }).uri
        ).toBe('https://cdn.example.com/a.png')
    })
})
