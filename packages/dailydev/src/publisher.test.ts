import { describe, expect, it } from 'bun:test'

import type { DailydevFetcher } from './contract'
import { createDailydevPublisher, normalizeDailydevApiKey } from './publisher'

const TOKEN = 'dailydev-secret-token-must-never-leak'

function jsonResponse(value: unknown, status = 200, headers?: Record<string, string>): Response {
    return Response.json(value, { status, headers })
}

function createFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: DailydevFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected daily.dev request')
        return response
    }
    return { calls, fetcher }
}

describe('daily.dev token validation', () => {
    it('trims a token and rejects blank or whitespace values', () => {
        expect(normalizeDailydevApiKey(`  ${TOKEN}  `)).toBe(TOKEN)
        expect(() => normalizeDailydevApiKey('')).toThrow()
        expect(() => normalizeDailydevApiKey('token with spaces')).toThrow()
    })
})

describe('daily.dev publisher', () => {
    it('reads the authenticated profile with bearer authorization', async () => {
        const fixture = createFetcher([
            jsonResponse({
                id: 'user-1',
                name: 'Ada Lovelace',
                username: 'ada',
                permalink: 'https://daily.dev/ada',
                image: 'https://media.daily.dev/ada.png',
            }),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        await expect(publisher.getProfile(TOKEN)).resolves.toEqual({
            kind: 'success',
            value: {
                id: 'user-1',
                name: 'Ada Lovelace',
                username: 'ada',
                permalink: 'https://daily.dev/ada',
                image: 'https://media.daily.dev/ada.png',
            },
        })
        expect(fixture.calls[0]?.input).toBe('https://dailydev.test/public/v1/profile/')
        expect(new Headers(fixture.calls[0]?.init?.headers).get('authorization')).toBe(
            `Bearer ${TOKEN}`
        )
        expect(fixture.calls[0]?.init?.redirect).toBe('error')
        expect(fixture.calls[0]?.init?.credentials).toBe('omit')
    })

    it('lists one bounded page of squads without looping', async () => {
        const fixture = createFetcher([
            jsonResponse({
                data: [
                    {
                        role: 'admin',
                        seat: true,
                        squad: {
                            id: 'squad-1',
                            name: 'Postdot',
                            handle: 'postdot',
                            permalink: 'https://app.daily.dev/squads/postdot',
                            image: null,
                            membersCount: 12,
                            features: { verified: false, apiPosting: true },
                        },
                    },
                ],
                pagination: { hasNextPage: true, cursor: 'next-cursor' },
            }),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        const result = await publisher.listSquads(TOKEN)
        expect(fixture.calls).toHaveLength(1)
        expect(fixture.calls[0]?.input).toBe('https://dailydev.test/public/v1/squads/?limit=100')
        expect(result).toEqual({
            kind: 'success',
            value: {
                squads: [
                    {
                        id: 'squad-1',
                        name: 'Postdot',
                        handle: 'postdot',
                        permalink: 'https://app.daily.dev/squads/postdot',
                        image: null,
                        role: 'admin',
                        apiPosting: true,
                    },
                ],
                hasNextPage: true,
                cursor: 'next-cursor',
            },
        })
    })

    it('publishes a written post to the profile destination', async () => {
        const fixture = createFetcher([
            jsonResponse({
                data: {
                    id: 'post-42',
                    status: 'published',
                    url: 'https://app.daily.dev/posts/post-42',
                },
            }),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        const outcome = await publisher.publishPost({
            apiKey: TOKEN,
            destination: { type: 'account', id: 'user-1', name: 'Ada' },
            title: 'Hello daily.dev',
            content: '# Body',
            imageUrl: 'https://media.example.test/cover.png',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: 'post-42',
            externalUrl: 'https://app.daily.dev/posts/post-42',
        })
        expect(fixture.calls[0]?.input).toBe('https://dailydev.test/public/v1/profile/posts')
        expect(JSON.parse(String(fixture.calls[0]?.init?.body))).toEqual({
            title: 'Hello daily.dev',
            content: '# Body',
            imageUrl: 'https://media.example.test/cover.png',
        })
        expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    })

    it('publishes a shared link to a squad and treats pending moderation as ambiguous', async () => {
        const fixture = createFetcher([
            jsonResponse({
                data: {
                    id: 'pending-99',
                    status: 'pending',
                    url: null,
                },
            }),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        const outcome = await publisher.publishPost({
            apiKey: TOKEN,
            destination: { type: 'channel', id: 'squad-1', name: 'Postdot' },
            url: 'https://example.com/release',
            commentary: 'Just shipped',
        })

        expect(fixture.calls[0]?.input).toBe('https://dailydev.test/public/v1/squads/squad-1/posts')
        expect(JSON.parse(String(fixture.calls[0]?.init?.body))).toEqual({
            url: 'https://example.com/release',
            commentary: 'Just shipped',
        })
        expect(outcome).toMatchObject({
            type: 'ambiguous',
            code: 'pending_moderation',
            pendingId: 'pending-99',
        })
    })

    it('preserves the upstream 400 reason while redacting any echoed token', async () => {
        const fixture = createFetcher([
            jsonResponse({ error: 'bad_request', message: `Image rejected for ${TOKEN}` }, 400),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        const outcome = await publisher.publishPost({
            apiKey: TOKEN,
            destination: { type: 'account', id: 'user-1', name: 'Ada' },
            title: 'Broken image',
            imageUrl: 'https://media.example.test/bad.svg',
        })

        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'invalid_request',
        })
        expect(JSON.stringify(outcome)).toContain('Image rejected')
        expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    })

    it('respects retry-after headers and JSON retryAfter on 429', async () => {
        const fixture = createFetcher([
            jsonResponse({ error: 'rate_limit', retryAfter: 120 }, 429, { 'retry-after': '45' }),
            jsonResponse({ error: 'rate_limit', retryAfter: 90 }, 429),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        const first = await publisher.publishPost({
            apiKey: TOKEN,
            destination: { type: 'account', id: 'user-1', name: 'Ada' },
            title: 'Post 1',
        })
        expect(first).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
            retryAfterMs: 45_000,
        })

        const second = await publisher.getProfile(TOKEN)
        expect(second).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({
                type: 'retryable_failure',
                code: 'rate_limited',
                retryAfterMs: 90_000,
            }),
        })
    })

    it('returns ambiguous on a broken connection during publish', async () => {
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: async () => {
                throw new Error(`socket reset for ${TOKEN}`)
            },
        })

        const outcome = await publisher.publishPost({
            apiKey: TOKEN,
            destination: { type: 'account', id: 'user-1', name: 'Ada' },
            title: 'Network drop',
        })
        expect(outcome).toMatchObject({
            type: 'ambiguous',
            code: 'network_failure',
        })
        expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    })

    it('returns not_ready when analytics returns 404 instead of zero', async () => {
        const fixture = createFetcher([
            jsonResponse({ error: 'not_found', message: 'Not ready' }, 404),
            jsonResponse({
                data: {
                    id: 'post-42',
                    impressions: 120,
                    reach: 80,
                    clicks: 15,
                    upvotes: 10,
                    comments: 3,
                    bookmarks: 5,
                    shares: 2,
                    limitedReachReason: null,
                },
            }),
        ])
        const publisher = createDailydevPublisher({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: fixture.fetcher,
        })

        await expect(
            publisher.getPostAnalytics({ apiKey: TOKEN, postId: 'post-42' })
        ).resolves.toEqual({ kind: 'not_ready' })
        await expect(
            publisher.getPostAnalytics({ apiKey: TOKEN, postId: 'post-42' })
        ).resolves.toEqual({
            kind: 'success',
            value: {
                postId: 'post-42',
                impressions: 120,
                reach: 80,
                clicks: 15,
                upvotes: 10,
                comments: 3,
                bookmarks: 5,
                shares: 2,
                limitedReachReason: null,
            },
        })
    })
})
