import { describe, expect, it } from 'bun:test'

import type { DiscourseFetcher } from './contract'
import { createDiscoursePublisher } from './publisher'

const SITE_URL = 'https://meta.discourse.org'
const API_USERNAME = 'postdot-bot'
const API_KEY = 'discourse-api-key-value'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: DiscourseFetcher = async (input, init) => {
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

function sessionResponse(scopes: readonly unknown[] = []): Response {
    return Response.json({ scopes })
}

function discourseError(
    status: number,
    body: Record<string, unknown>,
    headers: Record<string, string> = {}
): Response {
    return Response.json(body, { status, headers })
}

describe('Discourse publisher verification', () => {
    it('verifies the current session with API headers', async () => {
        const { calls, fetcher } = recordingFetcher([sessionResponse()])
        const publisher = createDiscoursePublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: `${SITE_URL}/`,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: 'postdot-bot',
                username: 'postdot-bot',
                siteUrl: SITE_URL,
                categoryId: null,
                categoryName: null,
            },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${SITE_URL}/session/scopes.json`)
        expect(headerOf(calls[0]!, 'api-key')).toBe(API_KEY)
        expect(headerOf(calls[0]!, 'api-username')).toBe(API_USERNAME)
        expect(headerOf(calls[0]!, 'accept')).toBe('application/json')
        expect(headerOf(calls[0]!, 'user-agent')).toBe('Postdot/0.1')
    })

    it('verifies the category when a category ID is provided', async () => {
        const { calls, fetcher } = recordingFetcher([
            sessionResponse(),
            Response.json({ category: { id: 42, name: 'Announcements' } }),
        ])
        const publisher = createDiscoursePublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 42,
        })

        expect(result).toMatchObject({
            kind: 'success',
            value: { categoryId: 42, categoryName: 'Announcements' },
        })
        expect(calls).toHaveLength(2)
        expect(calls[1]!.url).toBe(`${SITE_URL}/c/42/show.json`)
        expect(headerOf(calls[1]!, 'api-key')).toBe(API_KEY)
    })

    it('accepts a bare category object from the category endpoint', async () => {
        const { fetcher } = recordingFetcher([
            sessionResponse(),
            Response.json({ id: 7, name: 'General' }),
        ])
        const publisher = createDiscoursePublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 7,
        })

        expect(result).toMatchObject({
            kind: 'success',
            value: { categoryId: 7, categoryName: 'General' },
        })
    })

    it('maps a missing category to not_found and a forbidden category to forbidden', async () => {
        const missing = recordingFetcher([
            sessionResponse(),
            discourseError(404, { errors: ['Not Found'] }),
        ])
        const missingResult = await createDiscoursePublisher({
            fetcher: missing.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 999,
        })
        expect(missingResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'not_found' },
        })

        const forbidden = recordingFetcher([
            sessionResponse(),
            discourseError(403, { error_type: 'invalid_access' }),
        ])
        // error_type wins over status for the category lookup too.
        const forbiddenResult = await createDiscoursePublisher({
            fetcher: forbidden.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 999,
        })
        expect(forbiddenResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'authentication_required' },
        })

        const plainForbidden = recordingFetcher([
            sessionResponse(),
            discourseError(403, { errors: ['Forbidden'] }),
        ])
        const plainResult = await createDiscoursePublisher({
            fetcher: plainForbidden.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 999,
        })
        expect(plainResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'forbidden' },
        })
    })

    it('accepts a granular topics:write key and rejects read-only keys as forbidden', async () => {
        const granular = recordingFetcher([
            sessionResponse([{ key: 'topics:write', resource: 'topics', action: 'write' }]),
        ])
        const granularResult = await createDiscoursePublisher({
            fetcher: granular.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
        })
        expect(granularResult).toMatchObject({
            kind: 'success',
            value: { accountId: API_USERNAME, username: API_USERNAME },
        })

        const postsCreate = recordingFetcher([
            sessionResponse([{ resource: 'posts', action: 'create' }]),
        ])
        const postsResult = await createDiscoursePublisher({
            fetcher: postsCreate.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
        })
        expect(postsResult).toMatchObject({ kind: 'success' })

        const readOnly = recordingFetcher([
            sessionResponse([
                { key: 'topics:read', resource: 'topics', action: 'read' },
                { resource: 'global', action: 'read' },
            ]),
        ])
        const readOnlyResult = await createDiscoursePublisher({
            fetcher: readOnly.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 42,
        })
        expect(readOnlyResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'forbidden' },
        })
        // A read-only key is rejected before the category lookup.
        expect(readOnly.calls).toHaveLength(1)
        expect(JSON.stringify(readOnlyResult)).not.toContain(API_KEY)
    })

    it('maps a 401 scopes response to authentication_required', async () => {
        const rejected = recordingFetcher([discourseError(401, { errors: ['Unauthorized'] })])
        const result = await createDiscoursePublisher({
            fetcher: rejected.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'authentication_required' },
        })
    })

    it('maps invalid_access and not_logged_in error types to authentication_required', async () => {
        for (const errorType of ['invalid_access', 'not_logged_in']) {
            const { fetcher } = recordingFetcher([
                discourseError(403, { error_type: errorType, errors: ['nope'] }),
            ])
            const result = await createDiscoursePublisher({ fetcher }).verifyConnection({
                siteUrl: SITE_URL,
                apiUsername: API_USERNAME,
                apiKey: API_KEY,
            })
            expect(result).toMatchObject({
                kind: 'failure',
                outcome: { type: 'permanent_failure', code: 'authentication_required' },
            })
            expect(JSON.stringify(result)).not.toContain(API_KEY)
        }
    })

    it('rejects invalid credentials before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createDiscoursePublisher({ fetcher })

        const badUsername = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: 'two words',
            apiKey: API_KEY,
        })
        expect(badUsername).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })

        const badCategory = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            categoryId: 0,
        })
        expect(badCategory).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(calls).toHaveLength(0)
    })

    it('requires an injected fetcher', () => {
        expect(() =>
            createDiscoursePublisher({} as Parameters<typeof createDiscoursePublisher>[0])
        ).toThrow(TypeError)
    })
})

describe('Discourse publisher publishing', () => {
    it('publishes Markdown raw with category and builds the topic URL', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json(
                { id: 1001, topic_id: 900, topic_slug: 'hello-discourse' },
                { status: 200 }
            ),
        ])
        const publisher = createDiscoursePublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'Hello Discourse forum',
            bodyText: '# Hello\n\nFirst **post** in the forum.',
            categoryId: 42,
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '900',
            externalUrl: `${SITE_URL}/t/hello-discourse/900`,
        })
        expect(calls[0]!.url).toBe(`${SITE_URL}/posts.json`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(headerOf(calls[0]!, 'api-key')).toBe(API_KEY)
        expect(headerOf(calls[0]!, 'api-username')).toBe(API_USERNAME)
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
            title: 'Hello Discourse forum',
            raw: '# Hello\n\nFirst **post** in the forum.',
            category: 42,
        })
    })

    it('omits category and falls back to the post ID and plain topic URL', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ id: 55 })])
        const publisher = createDiscoursePublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A plain Discourse post',
            bodyText: 'Plain body text for the forum.',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '55',
            externalUrl: `${SITE_URL}/t/55`,
        })
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
            title: 'A plain Discourse post',
            raw: 'Plain body text for the forum.',
        })
    })

    it('uses the topic ID without a slug when the slug is absent or unsafe', async () => {
        const noSlug = recordingFetcher([Response.json({ id: 77, topic_id: 78 })])
        const noSlugOutcome = await createDiscoursePublisher({
            fetcher: noSlug.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A Discourse post without slug',
            bodyText: 'Body text for the forum post.',
        })
        expect(noSlugOutcome).toEqual({
            type: 'published',
            externalId: '78',
            externalUrl: `${SITE_URL}/t/78`,
        })

        const badSlug = recordingFetcher([
            Response.json({ id: 79, topic_id: 80, topic_slug: 'not a slug!' }),
        ])
        const badOutcome = await createDiscoursePublisher({ fetcher: badSlug.fetcher }).publishPost(
            {
                siteUrl: SITE_URL,
                apiUsername: API_USERNAME,
                apiKey: API_KEY,
                title: 'A Discourse post with bad slug',
                bodyText: 'Body text for the forum post.',
            }
        )
        expect(badOutcome).toEqual({
            type: 'published',
            externalId: '80',
            externalUrl: `${SITE_URL}/t/80`,
        })
    })

    it('rejects blank title and body before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createDiscoursePublisher({ fetcher })
        const base = {
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
        }

        expect(
            await publisher.publishPost({ ...base, title: '  ', bodyText: 'Body text here.' })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishPost({ ...base, title: 'A valid title here', bodyText: ' ' })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('classifies 422 and invalid_parameters as invalid_request', async () => {
        const byStatus = recordingFetcher([discourseError(422, { errors: ['Title is too short'] })])
        const statusOutcome = await createDiscoursePublisher({
            fetcher: byStatus.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'Short',
            bodyText: 'Body text for the forum post.',
        })
        expect(statusOutcome).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: expect.stringContaining('Title is too short'),
        })
        expect(JSON.stringify(statusOutcome)).not.toContain(API_KEY)

        const byType = recordingFetcher([
            discourseError(422, { error_type: 'invalid_parameters', errors: ['bad'] }),
        ])
        const typeOutcome = await createDiscoursePublisher({ fetcher: byType.fetcher }).publishPost(
            {
                siteUrl: SITE_URL,
                apiUsername: API_USERNAME,
                apiKey: API_KEY,
                title: 'A valid title here',
                bodyText: 'Body text for the forum post.',
            }
        )
        expect(typeOutcome).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
        })
    })

    it('classifies 401, 403 and 404 publish failures permanently', async () => {
        const cases = [
            [401, 'authentication_required'],
            [403, 'forbidden'],
            [404, 'not_found'],
        ] as const
        for (const [status, code] of cases) {
            const { fetcher } = recordingFetcher([discourseError(status, { errors: ['no'] })])
            const outcome = await createDiscoursePublisher({ fetcher }).publishPost({
                siteUrl: SITE_URL,
                apiUsername: API_USERNAME,
                apiKey: API_KEY,
                title: 'A valid title here',
                bodyText: 'Body text for the forum post.',
            })
            expect(outcome).toMatchObject({ type: 'permanent_failure', code })
            expect(JSON.stringify(outcome)).not.toContain(API_KEY)
        }
    })

    it('classifies 429 as rate_limited honoring Retry-After then wait_seconds', async () => {
        const byHeader = recordingFetcher([
            discourseError(
                429,
                { error_type: 'ratelimit', extras: { wait_seconds: 99 } },
                { 'retry-after': '17' }
            ),
        ])
        const headerOutcome = await createDiscoursePublisher({
            fetcher: byHeader.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(headerOutcome).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
            errorMessage: expect.stringContaining('17000'),
        })

        const byExtras = recordingFetcher([discourseError(429, { extras: { wait_seconds: 30 } })])
        const extrasOutcome = await createDiscoursePublisher({
            fetcher: byExtras.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(extrasOutcome).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
            errorMessage: expect.stringContaining('30000'),
        })
    })

    it('rounds fractional Retry-After and wait_seconds up to whole seconds', async () => {
        const byHeader = recordingFetcher([discourseError(429, {}, { 'retry-after': '2.4' })])
        const headerOutcome = await createDiscoursePublisher({
            fetcher: byHeader.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(headerOutcome).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
            errorMessage: expect.stringContaining('3000'),
        })

        const byExtras = recordingFetcher([discourseError(429, { extras: { wait_seconds: 1.2 } })])
        const extrasOutcome = await createDiscoursePublisher({
            fetcher: byExtras.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(extrasOutcome).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
            errorMessage: expect.stringContaining('2000'),
        })
    })

    it('classifies 5xx as ambiguous on publish and retryable on verify', async () => {
        const publishing = recordingFetcher([discourseError(500, { errors: ['boom'] })])
        const publishOutcome = await createDiscoursePublisher({
            fetcher: publishing.fetcher,
        }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(publishOutcome).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })

        const verifying = recordingFetcher([discourseError(503, { errors: ['boom'] })])
        const verifyOutcome = await createDiscoursePublisher({
            fetcher: verifying.fetcher,
        }).verifyConnection({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
        })
        expect(verifyOutcome).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })

    it('classifies network failures as ambiguous on publish without leaking credentials', async () => {
        const fetcher: DiscourseFetcher = async () => {
            throw new TypeError('fetch failed')
        }
        const publisher = createDiscoursePublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(JSON.stringify(outcome)).not.toContain(API_KEY)
        expect(JSON.stringify(outcome)).not.toContain(API_USERNAME)
    })

    it('treats a success response without identifiers as ambiguous', async () => {
        const { fetcher } = recordingFetcher([Response.json({})])
        const outcome = await createDiscoursePublisher({ fetcher }).publishPost({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'A valid title here',
            bodyText: 'Body text for the forum post.',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })
    })
})
