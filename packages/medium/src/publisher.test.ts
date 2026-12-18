import { describe, expect, it } from 'bun:test'

import { MEDIUM_USER_AGENT, type MediumFetcher } from './contract'
import { createMediumPublisher, publishMediumPost, verifyMediumConnection } from './publisher'

const ACCESS_TOKEN = 'medium-integration-token-value'
const USER_ID = 'user123'
const PUBLICATION_ID = 'pub456'
const API_BASE = 'https://api.medium.example.test/v1'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: MediumFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function meResponse(overrides: Record<string, unknown> = {}): Response {
    return Response.json({
        data: {
            id: USER_ID,
            username: 'annwriter',
            name: 'Ann Writer',
            url: 'https://medium.com/@annwriter',
            ...overrides,
        },
    })
}

function publicationsResponse(): Response {
    return Response.json({
        data: [
            {
                id: PUBLICATION_ID,
                name: 'Postdot Journal',
                url: 'https://medium.com/postdot-journal',
            },
        ],
    })
}

function postOk(): Response {
    return Response.json({
        data: {
            id: 'post789',
            title: 'A title',
            url: 'https://medium.com/@annwriter/a-title-post789',
        },
    })
}

function errorResponse(status: number, message: string): Response {
    return Response.json({ errors: [{ message, code: status }] }, { status })
}

function bodyJson(call: RecordedCall): Record<string, unknown> {
    return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

describe('Medium publisher verification', () => {
    it('verifies via /me and sends the Bearer token', async () => {
        const { calls, fetcher } = recordingFetcher([meResponse()])
        const publisher = createMediumPublisher({ fetcher, apiBaseUrl: API_BASE })

        const result = await publisher.verifyConnection({ accessToken: ACCESS_TOKEN })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: USER_ID,
                username: 'annwriter',
                name: 'Ann Writer',
                url: 'https://medium.com/@annwriter',
                publicationId: null,
                publicationName: null,
                publicationUrl: null,
            },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${API_BASE}/me`)
        const headers = new Headers(calls[0]!.init?.headers)
        expect(headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        expect(headers.get('user-agent')).toBe(MEDIUM_USER_AGENT)
    })

    it('looks up the publication when an ID is given and rejects one the account lacks', async () => {
        const ok = recordingFetcher([meResponse(), publicationsResponse()])
        const publisher = createMediumPublisher({ fetcher: ok.fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            publicationId: PUBLICATION_ID,
        })
        expect(result.kind).toBe('success')
        if (result.kind === 'success') {
            expect(result.value.publicationId).toBe(PUBLICATION_ID)
            expect(result.value.publicationName).toBe('Postdot Journal')
        }
        expect(ok.calls[1]!.url).toBe(`${API_BASE}/users/${USER_ID}/publications`)

        const missing = recordingFetcher([meResponse(), publicationsResponse()])
        const denied = await createMediumPublisher({
            fetcher: missing.fetcher,
            apiBaseUrl: API_BASE,
        }).verifyConnection({ accessToken: ACCESS_TOKEN, publicationId: 'pub-other' })
        expect(denied.kind).toBe('failure')
        if (denied.kind === 'failure') {
            expect(denied.outcome.type).toBe('permanent_failure')
            expect(denied.outcome.code).toBe('forbidden')
        }
    })

    it('maps 401 to authentication_required without leaking the token', async () => {
        const { fetcher } = recordingFetcher([errorResponse(401, 'Unauthorized')])
        const publisher = createMediumPublisher({ fetcher, apiBaseUrl: API_BASE })
        const result = await publisher.verifyConnection({ accessToken: ACCESS_TOKEN })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.code).toBe('authentication_required')
            expect(result.outcome.errorMessage).not.toContain(ACCESS_TOKEN)
        }
    })

    it('maps 429 to rate_limited and 5xx to retryable provider_failure', async () => {
        const limited = recordingFetcher([errorResponse(429, 'Too many requests')])
        const limitedResult = await createMediumPublisher({
            fetcher: limited.fetcher,
            apiBaseUrl: API_BASE,
        }).verifyConnection({ accessToken: ACCESS_TOKEN })
        expect(limitedResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'rate_limited' },
        })

        const down = recordingFetcher([new Response('x', { status: 503 })])
        const downResult = await createMediumPublisher({
            fetcher: down.fetcher,
            apiBaseUrl: API_BASE,
        }).verifyConnection({ accessToken: ACCESS_TOKEN })
        expect(downResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })

    it('rejects invalid tokens and publication IDs before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMediumPublisher({ fetcher, apiBaseUrl: API_BASE })
        expect(await publisher.verifyConnection({ accessToken: 'has space' })).toMatchObject({
            kind: 'failure',
            outcome: { code: 'invalid_input' },
        })
        expect(
            await publisher.verifyConnection({
                accessToken: ACCESS_TOKEN,
                publicationId: 'has space',
            })
        ).toMatchObject({ kind: 'failure', outcome: { code: 'invalid_input' } })
        expect(calls).toHaveLength(0)
    })
})

describe('Medium publisher posting', () => {
    it('publishes Markdown to the user posts endpoint with all options', async () => {
        const { calls, fetcher } = recordingFetcher([postOk()])
        const publisher = createMediumPublisher({ fetcher, apiBaseUrl: API_BASE })

        const outcome = await publisher.publishPost({
            accessToken: ACCESS_TOKEN,
            authorId: USER_ID,
            title: 'A title',
            content: '# Hello',
            tags: ['tech', 'writing'],
            canonicalUrl: 'https://example.com/original',
            publishStatus: 'draft',
            notifyFollowers: true,
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: 'post789',
            externalUrl: 'https://medium.com/@annwriter/a-title-post789',
        })
        expect(calls[0]!.url).toBe(`${API_BASE}/users/${USER_ID}/posts`)
        expect(bodyJson(calls[0]!)).toEqual({
            title: 'A title',
            contentFormat: 'markdown',
            content: '# Hello',
            tags: ['tech', 'writing'],
            canonicalUrl: 'https://example.com/original',
            publishStatus: 'draft',
            notifyFollowers: true,
        })
    })

    it('publishes to the publication endpoint when a publication ID is set', async () => {
        const { calls, fetcher } = recordingFetcher([postOk()])
        const outcome = await publishMediumPost({
            fetcher,
            accessToken: ACCESS_TOKEN,
            authorId: USER_ID,
            publicationId: PUBLICATION_ID,
            title: 'A title',
            content: 'Body',
        })
        expect(outcome.type).toBe('published')
        expect(calls[0]!.url).toContain(`/publications/${PUBLICATION_ID}/posts`)
    })

    it('rejects overlong titles, bodies, too many tags, and unsafe canonical URLs', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMediumPublisher({ fetcher, apiBaseUrl: API_BASE })
        const base = { accessToken: ACCESS_TOKEN, authorId: USER_ID, title: 'T', content: 'B' }
        expect(await publisher.publishPost({ ...base, title: 'x'.repeat(101) })).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_input',
        })
        expect(
            await publisher.publishPost({ ...base, content: 'x'.repeat(100_001) })
        ).toMatchObject({ code: 'invalid_input' })
        expect(
            await publisher.publishPost({ ...base, tags: ['a', 'b', 'c', 'd', 'e', 'f'] })
        ).toMatchObject({ code: 'invalid_input' })
        expect(
            await publisher.publishPost({ ...base, canonicalUrl: 'http://localhost/x' })
        ).toMatchObject({ code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('classifies Medium error bodies: forbidden, invalid content, and rate limited', async () => {
        const base = { accessToken: ACCESS_TOKEN, authorId: USER_ID, title: 'T', content: 'B' }
        const forbidden = recordingFetcher([
            errorResponse(403, 'The user is not a contributor to this publication'),
        ])
        expect(
            await createMediumPublisher({
                fetcher: forbidden.fetcher,
                apiBaseUrl: API_BASE,
            }).publishPost(base)
        ).toMatchObject({ type: 'permanent_failure', code: 'forbidden' })

        const invalid = recordingFetcher([errorResponse(400, 'Title is too long')])
        expect(
            await createMediumPublisher({
                fetcher: invalid.fetcher,
                apiBaseUrl: API_BASE,
            }).publishPost(base)
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_content' })

        const limited = recordingFetcher([errorResponse(200, 'Rate limit exceeded')])
        // A 200 body carrying errors is still classified, never published.
        const limitedOutcome = await createMediumPublisher({
            fetcher: limited.fetcher,
            apiBaseUrl: API_BASE,
        }).publishPost(base)
        expect(limitedOutcome).toMatchObject({ type: 'retryable_failure', code: 'rate_limited' })
    })

    it('treats a post response without an ID and a 5xx publish response as ambiguous', async () => {
        const base = { accessToken: ACCESS_TOKEN, authorId: USER_ID, title: 'T', content: 'B' }
        const noId = recordingFetcher([Response.json({ data: { title: 'T' } })])
        expect(
            await createMediumPublisher({
                fetcher: noId.fetcher,
                apiBaseUrl: API_BASE,
            }).publishPost(base)
        ).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })

        const down = recordingFetcher([errorResponse(503, 'Service unavailable')])
        expect(
            await createMediumPublisher({
                fetcher: down.fetcher,
                apiBaseUrl: API_BASE,
            }).publishPost(base)
        ).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })
    })

    it('treats a network failure during publish as ambiguous and redacts the token', async () => {
        const fetcher: MediumFetcher = async () => {
            throw new Error(`boom ${ACCESS_TOKEN}`)
        }
        const outcome = await createMediumPublisher({
            fetcher,
            apiBaseUrl: API_BASE,
        }).publishPost({
            accessToken: ACCESS_TOKEN,
            authorId: USER_ID,
            title: 'T',
            content: 'B',
        })
        expect(outcome.type).toBe('ambiguous')
        expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
    })

    it('exposes the standalone verify helper', async () => {
        const { fetcher } = recordingFetcher([meResponse()])
        const result = await verifyMediumConnection({
            fetcher,
            accessToken: ACCESS_TOKEN,
        })
        expect(result.kind).toBe('success')
    })
})
