import { describe, expect, it } from 'bun:test'

import type { LemmyFetcher } from './contract'
import { createLemmyPublisher } from './publisher'

const SITE_URL = 'https://lemmy.world'
const ACCESS_TOKEN = 'lemmy-jwt-token-value'
const COMMUNITY_NAME = 'technology'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: LemmyFetcher = async (input, init) => {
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

function siteResponse(): Response {
    return Response.json({
        my_user: {
            local_user_view: {
                person: { id: 7, name: 'postdot_bot' },
                local_user: { id: 7, person_id: 7 },
            },
        },
        site_view: { site: { id: 1, name: 'Lemmy.world' } },
    })
}

function communityResponse(): Response {
    return Response.json({
        community_view: {
            community: { id: 42, name: 'technology', title: 'Technology' },
        },
    })
}

function lemmyError(status: number, error: string, headers: Record<string, string> = {}): Response {
    return Response.json({ error }, { status, headers })
}

function postResponse(): Response {
    return Response.json({
        post_view: {
            post: { id: 99, name: 'A release post', ap_id: 'https://lemmy.world/post/99' },
        },
    })
}

describe('Lemmy publisher verification', () => {
    it('verifies the user with GET /site and resolves the community by name', async () => {
        const { calls, fetcher } = recordingFetcher([siteResponse(), communityResponse()])
        const publisher = createLemmyPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: `${SITE_URL}/`,
            accessToken: ACCESS_TOKEN,
            communityName: COMMUNITY_NAME,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: '7',
                username: 'postdot_bot',
                siteUrl: SITE_URL,
                communityId: 42,
                communityName: 'technology',
            },
        })
        expect(calls).toHaveLength(2)
        expect(calls[0]!.url).toBe(`${SITE_URL}/api/v3/site`)
        expect(headerOf(calls[0]!, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        expect(headerOf(calls[0]!, 'accept')).toBe('application/json')
        expect(headerOf(calls[0]!, 'user-agent')).toBe('Postdot/0.1')
        expect(calls[1]!.url).toBe(`${SITE_URL}/api/v3/community?name=technology`)
        expect(headerOf(calls[1]!, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
    })

    it('requires my_user.local_user_view.person in the site response', async () => {
        const { fetcher } = recordingFetcher([Response.json({ site_view: { site: { id: 1 } } })])
        const publisher = createLemmyPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityName: COMMUNITY_NAME,
        })

        expect(result).toEqual({
            kind: 'failure',
            outcome: {
                type: 'retryable_failure',
                effectOccurred: false,
                code: 'invalid_response',
                errorMessage: 'Lemmy returned an invalid session',
            },
        })
    })

    it('classifies a rejected token as unauthorized', async () => {
        const { fetcher } = recordingFetcher([lemmyError(401, 'not_logged_in')])
        const publisher = createLemmyPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityName: COMMUNITY_NAME,
        })

        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('permanent_failure')
            expect(result.outcome.code).toBe('authentication_required')
        }
    })

    it('classifies an unknown community as not found', async () => {
        const { fetcher } = recordingFetcher([
            siteResponse(),
            lemmyError(400, 'couldnt_find_community'),
        ])
        const publisher = createLemmyPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityName: COMMUNITY_NAME,
        })

        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('permanent_failure')
            expect(result.outcome.code).toBe('not_found')
        }
    })

    it('rejects invalid input without calling Lemmy', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createLemmyPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            siteUrl: 'http://lemmy.world',
            accessToken: ACCESS_TOKEN,
            communityName: COMMUNITY_NAME,
        })

        expect(calls).toHaveLength(0)
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('permanent_failure')
            expect(result.outcome.code).toBe('invalid_input')
        }
    })
})

describe('Lemmy publisher post creation', () => {
    it('creates a post with community_id, name and Markdown body', async () => {
        const { calls, fetcher } = recordingFetcher([postResponse()])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'A release post',
            bodyText: '# Hello Lemmy',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '99',
            externalUrl: `${SITE_URL}/post/99`,
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${SITE_URL}/api/v3/post`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(headerOf(calls[0]!, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        expect(headerOf(calls[0]!, 'content-type')).toBe('application/json')
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
            community_id: 42,
            name: 'A release post',
            body: '# Hello Lemmy',
        })
    })

    it('sends an optional validated link and nsfw flag', async () => {
        const { calls, fetcher } = recordingFetcher([postResponse()])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'A linked story',
            bodyText: 'Worth reading.',
            url: 'https://example.com/story',
            nsfw: true,
        })

        expect(outcome.type).toBe('published')
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
            community_id: 42,
            name: 'A linked story',
            body: 'Worth reading.',
            url: 'https://example.com/story',
            nsfw: true,
        })
    })

    it('rejects an unsafe link before calling Lemmy', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'A linked story',
            bodyText: 'Worth reading.',
            url: 'javascript:alert(1)',
        })

        expect(calls).toHaveLength(0)
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
    })

    it('rejects over-limit title and body without calling Lemmy', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createLemmyPublisher({ fetcher })

        const longTitle = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'x'.repeat(201),
            bodyText: 'Body',
        })
        expect(longTitle).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })

        const longBody = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'x'.repeat(10_001),
        })
        expect(longBody).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('classifies validation errors as invalid content without leaking the token', async () => {
        const { fetcher } = recordingFetcher([lemmyError(400, `bad_request token=${ACCESS_TOKEN}`)])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })

        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
        if (outcome.type === 'permanent_failure') {
            expect(outcome.errorMessage).not.toContain(ACCESS_TOKEN)
        }
    })

    it('classifies forbidden as a permanent failure', async () => {
        const { fetcher } = recordingFetcher([lemmyError(403, 'not_logged_in')])
        // A 403 carrying an auth error still resolves to authentication; use a plain 403.
        const outcome = await createLemmyPublisher({ fetcher }).publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })
        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })

        const plain = recordingFetcher([lemmyError(403, 'too_many_requests')])
        const plainOutcome = await createLemmyPublisher({ fetcher: plain.fetcher }).publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })
        expect(plainOutcome).toMatchObject({ type: 'permanent_failure', code: 'forbidden' })
    })

    it('classifies rate limiting with the retry interval', async () => {
        const { fetcher } = recordingFetcher([
            lemmyError(429, 'rate_limit_error', { 'retry-after': '30' }),
        ])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })

        expect(outcome).toEqual({
            type: 'retryable_failure',
            effectOccurred: false,
            code: 'rate_limited',
            errorMessage: 'Lemmy rate-limited the request; retry after 30000 milliseconds',
        })
    })

    it('treats a server error after publish as ambiguous', async () => {
        const { fetcher } = recordingFetcher([lemmyError(500, 'internal_error')])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })

        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })
    })

    it('treats a network failure after publish as ambiguous', async () => {
        const fetcher: LemmyFetcher = async () => {
            throw new Error('socket reset')
        }
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })

        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
    })

    it('treats a missing post identifier as ambiguous', async () => {
        const { fetcher } = recordingFetcher([Response.json({ post_view: { post: {} } })])
        const publisher = createLemmyPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Title',
            bodyText: 'Body',
        })

        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })
    })
})
