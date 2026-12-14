import { describe, expect, it } from 'bun:test'

import { REDDIT_USER_AGENT, type RedditFetcher } from './contract'
import { createRedditPublisher, publishRedditPost, verifyRedditConnection } from './publisher'

const ACCESS_TOKEN = 'reddit-access-token-value'
const SUBREDDIT = 'postdot'
const API_BASE = 'https://oauth.example.test'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: RedditFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function meResponse(overrides: Record<string, unknown> = {}): Response {
    return Response.json({ name: 'postdot_bot', id: 't2_abc123', ...overrides })
}

function aboutResponse(overrides: Record<string, unknown> = {}): Response {
    return Response.json({
        kind: 't5',
        data: {
            display_name: SUBREDDIT,
            display_name_prefixed: `r/${SUBREDDIT}`,
            subreddit_type: 'public',
            quarantine: false,
            ...overrides,
        },
    })
}

function submitOk(): Response {
    return Response.json({
        json: {
            errors: [],
            data: {
                name: 't3_abc123',
                url: 'https://www.reddit.com/r/postdot/comments/abc123/a_title/',
            },
        },
    })
}

function bodyParams(call: RecordedCall): URLSearchParams {
    return new URLSearchParams(String(call.init?.body))
}

describe('Reddit publisher verification', () => {
    it('verifies via /api/v1/me and the subreddit about endpoint and sends the User-Agent', async () => {
        const { calls, fetcher } = recordingFetcher([meResponse(), aboutResponse()])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })

        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            subreddit: 'r/postdot',
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: 't2_abc123',
                username: 'postdot_bot',
                subreddit: SUBREDDIT,
                subredditName: 'r/postdot',
                subredditType: 'public',
            },
        })
        expect(calls).toHaveLength(2)
        expect(calls[0]!.url).toBe(`${API_BASE}/api/v1/me`)
        expect(calls[1]!.url).toBe(`${API_BASE}/r/${SUBREDDIT}/about`)
        for (const call of calls) {
            const headers = new Headers(call.init?.headers)
            expect(headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
            expect(headers.get('user-agent')).toBe(REDDIT_USER_AGENT)
            expect(REDDIT_USER_AGENT).toBe('postdot/0.1.0 (https://postdot.app)')
        }
    })

    it('falls back to the username as the account ID when id is absent', async () => {
        const { fetcher } = recordingFetcher([meResponse({ id: undefined }), aboutResponse()])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
        })
        expect(result).toMatchObject({
            kind: 'success',
            value: { accountId: 'postdot_bot' },
        })
    })

    it('rejects a quarantined subreddit as forbidden', async () => {
        const { fetcher } = recordingFetcher([meResponse(), aboutResponse({ quarantine: true })])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('permanent_failure')
            expect(result.outcome.code).toBe('forbidden')
            expect(result.outcome.errorMessage).toContain('quarantined')
        }
    })

    it('rejects a private subreddit as forbidden and an archived one as invalid content', async () => {
        const privateSub = recordingFetcher([
            meResponse(),
            aboutResponse({ subreddit_type: 'private' }),
        ])
        const privateResult = await createRedditPublisher({
            fetcher: privateSub.fetcher,
            apiBaseUrl: API_BASE,
        }).verifyConnection({ accessToken: ACCESS_TOKEN, subreddit: SUBREDDIT })
        expect(privateResult.kind).toBe('failure')
        if (privateResult.kind === 'failure') {
            expect(privateResult.outcome.code).toBe('forbidden')
        }

        const archived = recordingFetcher([
            meResponse(),
            aboutResponse({ subreddit_type: 'archived' }),
        ])
        const archivedResult = await createRedditPublisher({
            fetcher: archived.fetcher,
            apiBaseUrl: API_BASE,
        }).verifyConnection({ accessToken: ACCESS_TOKEN, subreddit: SUBREDDIT })
        expect(archivedResult.kind).toBe('failure')
        if (archivedResult.kind === 'failure') {
            expect(archivedResult.outcome.code).toBe('invalid_content')
        }
    })

    it('maps a missing subreddit (404) to invalid_content', async () => {
        const { fetcher } = recordingFetcher([
            meResponse(),
            Response.json({ message: 'Not Found', error: 404 }, { status: 404 }),
        ])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('permanent_failure')
            expect(result.outcome.code).toBe('invalid_content')
        }
    })

    it('maps 401 from /api/v1/me to authentication_required and never leaks the token', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ message: 'Unauthorized', error: 401 }, { status: 401 }),
        ])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.code).toBe('authentication_required')
            expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
        }
    })

    it('rejects invalid input before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: 'has space',
            subreddit: SUBREDDIT,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') expect(result.outcome.code).toBe('invalid_input')
        expect(calls).toHaveLength(0)
    })

    it('treats oversized verification responses as a retryable invalid response', async () => {
        const { fetcher } = recordingFetcher([new Response('x'.repeat(70_000), { status: 200 })])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('retryable_failure')
            expect(result.outcome.code).toBe('invalid_response')
        }
    })

    it('exposes verifyRedditConnection with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([meResponse(), aboutResponse()])
        const result = await verifyRedditConnection({
            fetcher,
            apiBaseUrl: API_BASE,
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
        })
        expect(result.kind).toBe('success')
    })
})

describe('Reddit publisher submission', () => {
    it('submits a self post with api_type json, sr, kind and resubmit', async () => {
        const { calls, fetcher } = recordingFetcher([submitOk()])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })

        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A title',
            text: 'Body text',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: 't3_abc123',
            externalUrl: 'https://www.reddit.com/r/postdot/comments/abc123/a_title/',
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${API_BASE}/api/submit`)
        expect(calls[0]!.init?.method).toBe('POST')
        const headers = new Headers(calls[0]!.init?.headers)
        expect(headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        expect(headers.get('user-agent')).toBe(REDDIT_USER_AGENT)
        const params = bodyParams(calls[0]!)
        expect(params.get('api_type')).toBe('json')
        expect(params.get('sr')).toBe(SUBREDDIT)
        expect(params.get('kind')).toBe('self')
        expect(params.get('title')).toBe('A title')
        expect(params.get('text')).toBe('Body text')
        expect(params.get('resubmit')).toBe('true')
        expect(params.get('url')).toBeNull()
    })

    it('submits a link post with url and optional flair, nsfw and spoiler flags', async () => {
        const { calls, fetcher } = recordingFetcher([submitOk()])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })

        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A link',
            url: 'https://example.com/story',
            flairId: 't5_flair1',
            nsfw: true,
            spoiler: true,
        })

        expect(outcome.type).toBe('published')
        const params = bodyParams(calls[0]!)
        expect(params.get('kind')).toBe('link')
        expect(params.get('url')).toBe('https://example.com/story')
        expect(params.get('text')).toBeNull()
        expect(params.get('flair_id')).toBe('t5_flair1')
        expect(params.get('nsfw')).toBe('true')
        expect(params.get('spoiler')).toBe('true')
    })

    it('publishes without an external URL when Reddit returns a non-HTTPS url', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({
                json: { errors: [], data: { name: 't3_xyz', url: 'http://example.test/x' } },
            }),
        ])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A title',
            text: 'Body',
        })
        expect(outcome).toEqual({ type: 'published', externalId: 't3_xyz' })
    })

    it('classifies HTTP 200 submit errors by Reddit error code', async () => {
        const cases = [
            {
                code: 'RATELIMIT',
                type: 'retryable_failure',
                outcomeCode: 'rate_limited',
            },
            {
                code: 'SUBREDDIT_NOEXIST',
                type: 'permanent_failure',
                outcomeCode: 'invalid_content',
            },
            {
                code: 'NO_TEXT',
                type: 'permanent_failure',
                outcomeCode: 'invalid_content',
            },
            {
                code: 'BAD_URL',
                type: 'permanent_failure',
                outcomeCode: 'invalid_content',
            },
            {
                code: 'FLAIR_REQUIRED',
                type: 'permanent_failure',
                outcomeCode: 'invalid_content',
            },
            {
                code: 'USER_REQUIRED',
                type: 'permanent_failure',
                outcomeCode: 'authentication_required',
            },
        ] as const
        for (const testCase of cases) {
            const { fetcher } = recordingFetcher([
                Response.json({
                    json: { errors: [[testCase.code, 'a user facing detail', 'field']] },
                }),
            ])
            const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
            const outcome = await publisher.publishPost({
                accessToken: ACCESS_TOKEN,
                subreddit: SUBREDDIT,
                title: 'A title',
                text: 'Body',
            })
            expect(outcome.type).toBe(testCase.type)
            if (outcome.type !== 'published' && outcome.type !== 'ambiguous') {
                expect(outcome.code).toBe(testCase.outcomeCode)
            }
            expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
        }
    })

    it('redacts the access token from submit error summaries', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({
                json: {
                    errors: [['BAD_URL', `bad url mentioning ${ACCESS_TOKEN} here`]],
                },
            }),
        ])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A title',
            url: 'https://example.com/story',
        })
        expect(outcome.type).toBe('permanent_failure')
        expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
        if (outcome.type === 'permanent_failure') {
            expect(outcome.errorMessage).toContain('[redacted]')
        }
    })

    it('classifies HTTP failures on submit', async () => {
        const cases = [
            { status: 401, type: 'permanent_failure', code: 'authentication_required' },
            { status: 403, type: 'permanent_failure', code: 'forbidden' },
            { status: 429, type: 'retryable_failure', code: 'rate_limited' },
            { status: 500, type: 'ambiguous', code: 'provider_failure' },
        ] as const
        for (const testCase of cases) {
            const { fetcher } = recordingFetcher([
                new Response('oops', { status: testCase.status }),
            ])
            const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
            const outcome = await publisher.publishPost({
                accessToken: ACCESS_TOKEN,
                subreddit: SUBREDDIT,
                title: 'A title',
                text: 'Body',
            })
            expect(outcome.type).toBe(testCase.type)
            if (outcome.type !== 'published') {
                expect(outcome.code).toBe(testCase.code)
            }
        }
    })

    it('treats a network failure after submission as ambiguous', async () => {
        const fetcher: RedditFetcher = async () => {
            throw new TypeError('fetch failed')
        }
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A title',
            text: 'Body',
        })
        expect(outcome.type).toBe('ambiguous')
        if (outcome.type === 'ambiguous') expect(outcome.code).toBe('network_failure')
    })

    it('treats a successful response without a post id as ambiguous', async () => {
        const { fetcher } = recordingFetcher([Response.json({ json: { errors: [], data: {} } })])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A title',
            text: 'Body',
        })
        expect(outcome.type).toBe('ambiguous')
        if (outcome.type === 'ambiguous') expect(outcome.code).toBe('missing_post_id')
    })

    it('rejects blank titles, overlong titles, missing text and bad links before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createRedditPublisher({ fetcher, apiBaseUrl: API_BASE })
        const invalidInputs = [
            { title: '  ', text: 'Body' },
            { title: 'x'.repeat(301), text: 'Body' },
            { title: 'A title' },
            { title: 'A title', text: '   ' },
            { title: 'A title', url: 'ftp://example.com/x' },
            { title: 'A title', text: 'Body', flairId: 'has space' },
        ]
        for (const input of invalidInputs) {
            const outcome = await publisher.publishPost({
                accessToken: ACCESS_TOKEN,
                subreddit: SUBREDDIT,
                ...input,
            })
            expect(outcome.type).toBe('permanent_failure')
            if (outcome.type === 'permanent_failure') {
                expect(outcome.code).toBe('invalid_input')
            }
        }
        expect(calls).toHaveLength(0)
    })

    it('exposes publishRedditPost with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([submitOk()])
        const outcome = await publishRedditPost({
            fetcher,
            apiBaseUrl: API_BASE,
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A title',
            text: 'Body',
        })
        expect(outcome.type).toBe('published')
    })
})
