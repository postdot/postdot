import { describe, expect, it } from 'bun:test'

import type { MicropubFetcher } from './contract'
import { createMicropubPublisher, publishMicropubPost, verifyMicropubConnection } from './publisher'

const ENDPOINT_URL = 'https://micro.blog/micropub'
const ACCESS_TOKEN = 'micropub-access-token-value'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: MicropubFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function headerOf(call: RecordedCall, name: string): string {
    return new Headers(call.init?.headers).get(name) ?? ''
}

function micropubError(
    status: number,
    body: Record<string, unknown>,
    headers: Record<string, string> = {}
): Response {
    return Response.json(body, { status, headers })
}

function createdResponse(location: string | null, body: unknown = null): Response {
    const headers: Record<string, string> = {}
    if (location !== null) headers.location = location
    if (body === null) return new Response(null, { status: 201, headers })
    return Response.json(body, { status: 201, headers })
}

function formOf(call: RecordedCall): URLSearchParams {
    return new URLSearchParams(String(call.init?.body ?? ''))
}

describe('Micropub publisher verification', () => {
    it('verifies the endpoint with a Bearer token via the config query', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ 'syndicate-to': [] })])
        const publisher = createMicropubPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            endpointUrl: `${ENDPOINT_URL}/`,
            accessToken: ACCESS_TOKEN,
        })

        expect(result).toEqual({
            kind: 'success',
            value: { accountId: ENDPOINT_URL, endpointUrl: ENDPOINT_URL },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${ENDPOINT_URL}?q=config`)
        expect(headerOf(calls[0]!, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        expect(headerOf(calls[0]!, 'accept')).toBe('application/json')
        expect(headerOf(calls[0]!, 'user-agent')).toBe('Postdot/0.1')
        expect(calls[0]!.init?.method).toBe('GET')
        expect(calls[0]!.init?.redirect).toBe('error')
    })

    it('accepts an empty config object', async () => {
        const { fetcher } = recordingFetcher([Response.json({})])
        const result = await createMicropubPublisher({ fetcher }).verifyConnection({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({ kind: 'success' })
    })

    it('accepts any 2xx config response, including non-object JSON bodies', async () => {
        for (const body of [[], 'ok', 42, null] as const) {
            const { fetcher } = recordingFetcher([Response.json(body)])
            const result = await createMicropubPublisher({ fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
            expect(result).toMatchObject({
                kind: 'success',
                value: { accountId: ENDPOINT_URL, endpointUrl: ENDPOINT_URL },
            })
        }
    })

    it('accepts a 200 config response with an empty body', async () => {
        const { fetcher } = recordingFetcher([new Response(null, { status: 200 })])
        const result = await createMicropubPublisher({ fetcher }).verifyConnection({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'success',
            value: { accountId: ENDPOINT_URL, endpointUrl: ENDPOINT_URL },
        })
    })

    it('maps 401 and OAuth error codes to authentication_required', async () => {
        const cases = [
            micropubError(401, { errors: ['Unauthorized'] }),
            micropubError(401, { error: 'invalid_token', error_description: 'bad token' }),
            micropubError(403, { error: 'unauthorized' }),
        ]
        for (const response of cases) {
            const { fetcher } = recordingFetcher([response])
            const result = await createMicropubPublisher({ fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
            expect(result).toMatchObject({
                kind: 'failure',
                outcome: { type: 'permanent_failure', code: 'authentication_required' },
            })
            expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
        }
    })

    it('maps 403 and scope errors to forbidden, 404 to not_found', async () => {
        const forbidden = recordingFetcher([micropubError(403, { error: 'insufficient_scope' })])
        expect(
            await createMicropubPublisher({ fetcher: forbidden.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'forbidden' },
        })

        const plainForbidden = recordingFetcher([micropubError(403, { error: 'forbidden' })])
        expect(
            await createMicropubPublisher({ fetcher: plainForbidden.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({ outcome: { code: 'forbidden' } })

        const missing = recordingFetcher([micropubError(404, { error: 'not_found' })])
        expect(
            await createMicropubPublisher({ fetcher: missing.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'not_found' },
        })
    })

    it('maps invalid_request errors with a sanitized bounded description', async () => {
        const { fetcher } = recordingFetcher([
            micropubError(400, {
                error: 'invalid_request',
                error_description: '  bad\nrequest\twith   spaces  ',
            }),
        ])
        const result = await createMicropubPublisher({ fetcher }).verifyConnection({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'Micropub rejected the request: bad request with spaces',
            },
        })
    })

    it('maps rate limiting with integer and fractional Retry-After seconds', async () => {
        const integer = recordingFetcher([micropubError(429, {}, { 'retry-after': '2' })])
        expect(
            await createMicropubPublisher({ fetcher: integer.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: expect.stringContaining('2000 milliseconds'),
            },
        })

        const fractional = recordingFetcher([micropubError(429, {}, { 'retry-after': '1.5' })])
        expect(
            await createMicropubPublisher({ fetcher: fractional.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            outcome: {
                code: 'rate_limited',
                errorMessage: expect.stringContaining('2000 milliseconds'),
            },
        })
    })

    it('maps server failures, redirects and network errors to retryable on verify', async () => {
        const server = recordingFetcher([micropubError(500, {})])
        expect(
            await createMicropubPublisher({ fetcher: server.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({ outcome: { type: 'retryable_failure', code: 'provider_failure' } })

        const redirect = recordingFetcher([
            new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/' } }),
        ])
        expect(
            await createMicropubPublisher({ fetcher: redirect.fetcher }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({ outcome: { type: 'retryable_failure', code: 'provider_failure' } })

        const failing: MicropubFetcher = async () => {
            throw new TypeError('fetch failed')
        }
        expect(
            await createMicropubPublisher({ fetcher: failing }).verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({ outcome: { type: 'retryable_failure', code: 'provider_failure' } })
    })

    it('rejects invalid credentials without calling the endpoint', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMicropubPublisher({ fetcher })
        expect(
            await publisher.verifyConnection({
                endpointUrl: 'http://micro.blog/micropub',
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(
            await publisher.verifyConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: 'has space',
            })
        ).toMatchObject({ outcome: { code: 'invalid_input' } })
        expect(calls).toHaveLength(0)
    })
})

describe('Micropub publisher publishing', () => {
    it('publishes a titled entry form-encoded and returns the Location URL', async () => {
        const postUrl = 'https://micro.blog/john/posts/2026/hello'
        const { calls, fetcher } = recordingFetcher([createdResponse(postUrl)])
        const publisher = createMicropubPublisher({ fetcher })

        const result = await publisher.publishPost({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            title: 'Hello Micropub',
            bodyText: '# Hello\n\nBody text',
        })

        expect(result).toEqual({
            type: 'published',
            externalId: postUrl,
            externalUrl: postUrl,
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(ENDPOINT_URL)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(headerOf(calls[0]!, 'content-type')).toBe(
            'application/x-www-form-urlencoded; charset=utf-8'
        )
        expect(headerOf(calls[0]!, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        const form = formOf(calls[0]!)
        expect(form.get('h')).toBe('entry')
        expect(form.get('name')).toBe('Hello Micropub')
        expect(form.get('content')).toBe('# Hello\n\nBody text')
    })

    it('omits the name field when the title is empty, blank, null or missing', async () => {
        for (const title of ['', '   ', null, undefined] as const) {
            const { calls, fetcher } = recordingFetcher([
                createdResponse('https://micro.blog/posts/1'),
            ])
            const result = await createMicropubPublisher({ fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                title,
                bodyText: 'Body only',
            })
            expect(result).toMatchObject({ type: 'published' })
            const form = formOf(calls[0]!)
            expect(form.has('name')).toBe(false)
            expect(form.get('h')).toBe('entry')
            expect(form.get('content')).toBe('Body only')
        }
    })

    it('accepts 202 and resolves a relative Location against the endpoint origin', async () => {
        const accepted = new Response(null, {
            status: 202,
            headers: { location: '/posts/2026/hello' },
        })
        const { fetcher } = recordingFetcher([accepted])
        const result = await createMicropubPublisher({ fetcher }).publishPost({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body',
        })
        expect(result).toEqual({
            type: 'published',
            externalId: 'https://micro.blog/posts/2026/hello',
            externalUrl: 'https://micro.blog/posts/2026/hello',
        })
    })

    it('resolves a relative Location against the endpoint URL path', async () => {
        const { fetcher } = recordingFetcher([createdResponse('posts/2026/hello')])
        const result = await createMicropubPublisher({ fetcher }).publishPost({
            endpointUrl: 'https://micro.blog/blog/micropub',
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body',
        })
        expect(result).toEqual({
            type: 'published',
            externalId: 'https://micro.blog/blog/posts/2026/hello',
            externalUrl: 'https://micro.blog/blog/posts/2026/hello',
        })
    })

    it('falls back to the JSON body url when no Location header is present', async () => {
        const { fetcher } = recordingFetcher([
            createdResponse(null, { url: 'https://micro.blog/posts/2' }),
        ])
        const result = await createMicropubPublisher({ fetcher }).publishPost({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body',
        })
        expect(result).toMatchObject({
            type: 'published',
            externalId: 'https://micro.blog/posts/2',
        })
    })

    it('returns ambiguous missing_location when 201 has no usable URL', async () => {
        const cases: Response[] = [
            createdResponse(null),
            createdResponse('javascript:alert(1)'),
            createdResponse(null, {}),
            createdResponse(null, { url: 'not a url with spaces' }),
        ]
        for (const response of cases) {
            const { fetcher } = recordingFetcher([response])
            const result = await createMicropubPublisher({ fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
            expect(result).toMatchObject({
                type: 'ambiguous',
                code: 'missing_location',
            })
            expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
        }
    })

    it('rejects blank or oversized bodies and oversized titles without calling out', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMicropubPublisher({ fetcher })
        for (const bodyText of ['', '   ', 'x'.repeat(32_001)]) {
            expect(
                await publisher.publishPost({
                    endpointUrl: ENDPOINT_URL,
                    accessToken: ACCESS_TOKEN,
                    bodyText,
                })
            ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        }
        expect(
            await publisher.publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                title: 'x'.repeat(256),
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('maps authentication, forbidden, not found and invalid request failures', async () => {
        const cases: ReadonlyArray<readonly [Response, string]> = [
            [micropubError(401, { error: 'invalid_token' }), 'authentication_required'],
            [micropubError(403, { error: 'insufficient_scope' }), 'forbidden'],
            [micropubError(404, {}), 'not_found'],
            [
                micropubError(422, {
                    error: 'invalid_request',
                    error_description: 'content is missing',
                }),
                'invalid_request',
            ],
            [micropubError(400, {}), 'invalid_request'],
        ]
        for (const [response, code] of cases) {
            const { fetcher } = recordingFetcher([response])
            const result = await createMicropubPublisher({ fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
            expect(result).toMatchObject({ type: 'permanent_failure', code })
            expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
        }
    })

    it('surfaces a bounded sanitized error_description for invalid requests', async () => {
        const long = `bad ${'x'.repeat(500)}`
        const { fetcher } = recordingFetcher([
            micropubError(400, { error: 'invalid_request', error_description: long }),
        ])
        const result = await createMicropubPublisher({ fetcher }).publishPost({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body',
        })
        const errorMessage = result.type === 'permanent_failure' ? result.errorMessage : ''
        expect(result).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: expect.stringContaining('bad xxx'),
        })
        expect(errorMessage.length <= 240).toBe(true)
    })

    it('redacts the access token when an endpoint echoes it in error_description', async () => {
        const { fetcher } = recordingFetcher([
            micropubError(400, {
                error: 'invalid_request',
                error_description: `token ${ACCESS_TOKEN} was rejected`,
            }),
        ])
        const result = await createMicropubPublisher({ fetcher }).publishPost({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body',
        })
        expect(result).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
        expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
        if (result.type === 'permanent_failure') {
            expect(result.errorMessage).toContain('[redacted]')
        }
    })

    it('maps rate limiting to a retryable failure', async () => {
        const { fetcher } = recordingFetcher([micropubError(429, {}, { 'retry-after': '3' })])
        expect(
            await createMicropubPublisher({ fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
        ).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
            errorMessage: expect.stringContaining('3000 milliseconds'),
        })
    })

    it('maps 5xx, redirects, timeouts and network errors to ambiguous on publish', async () => {
        const server = recordingFetcher([micropubError(503, {})])
        expect(
            await createMicropubPublisher({ fetcher: server.fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })

        const redirect = recordingFetcher([
            new Response(null, { status: 301, headers: { location: 'https://elsewhere.test/' } }),
        ])
        expect(
            await createMicropubPublisher({ fetcher: redirect.fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })

        const timingOut: MicropubFetcher = async () => {
            throw new DOMException('timed out', 'TimeoutError')
        }
        expect(
            await createMicropubPublisher({ fetcher: timingOut }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })

        const failing: MicropubFetcher = async () => {
            throw new TypeError('fetch failed')
        }
        const result = await createMicropubPublisher({ fetcher: failing }).publishPost({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body',
        })
        expect(result).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
    })

    it('treats an unexpected success status as ambiguous', async () => {
        const { fetcher } = recordingFetcher([Response.json({}, { status: 200 })])
        expect(
            await createMicropubPublisher({ fetcher }).publishPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'unexpected_response' })
    })
})

describe('Micropub publisher helpers', () => {
    it('verifies and publishes through the one-shot helpers', async () => {
        const verified = recordingFetcher([Response.json({})])
        expect(
            await verifyMicropubConnection({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                fetcher: verified.fetcher,
            })
        ).toMatchObject({ kind: 'success' })

        const published = recordingFetcher([createdResponse('https://micro.blog/posts/9')])
        expect(
            await publishMicropubPost({
                endpointUrl: ENDPOINT_URL,
                accessToken: ACCESS_TOKEN,
                bodyText: 'Body',
                fetcher: published.fetcher,
            })
        ).toMatchObject({ type: 'published', externalId: 'https://micro.blog/posts/9' })
    })

    it('requires a fetcher and a positive timeout', () => {
        expect(() =>
            createMicropubPublisher({} as Parameters<typeof createMicropubPublisher>[0])
        ).toThrow(TypeError)
        const { fetcher } = recordingFetcher([])
        expect(() => createMicropubPublisher({ fetcher, timeoutMs: 0 })).toThrow(TypeError)
        expect(() => createMicropubPublisher({ fetcher, timeoutMs: 1.5 })).toThrow(TypeError)
    })
})
