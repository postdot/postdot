import { describe, expect, it } from 'bun:test'

import type { PinterestFetcher } from './contract'
import { createPinterestPublisher } from './publisher'

const ACCESS_TOKEN = 'pinterest-access-token-value'
const BOARD_ID = '549755885166'
const IMAGE_URL = 'https://cdn.example.com/pin.png'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: PinterestFetcher = async (input, init) => {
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

function bodyOf(call: RecordedCall): Record<string, unknown> {
    return JSON.parse(String(call.init?.body ?? '{}')) as Record<string, unknown>
}

function pinError(status: number, message: string, headers: Record<string, string> = {}): Response {
    return Response.json({ code: status, message }, { status, headers })
}

function publishInput(overrides: Record<string, unknown> = {}) {
    return {
        accessToken: ACCESS_TOKEN,
        boardId: BOARD_ID,
        title: 'A Postdot pin',
        media: { kind: 'image_url' as const, url: IMAGE_URL },
        ...overrides,
    }
}

describe('Pinterest publisher verification', () => {
    it('verifies the account and the board with the bearer token', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ username: 'postdot', account_type: 'BUSINESS' }),
            Response.json({ id: BOARD_ID, name: 'Release notes' }),
        ])
        const publisher = createPinterestPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            accessToken: ACCESS_TOKEN,
            boardId: BOARD_ID,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: 'postdot',
                username: 'postdot',
                boardId: BOARD_ID,
                boardName: 'Release notes',
            },
        })
        expect(calls).toHaveLength(2)
        expect(calls[0]!.url).toBe('https://api.pinterest.com/v5/user_account')
        expect(calls[1]!.url).toBe(`https://api.pinterest.com/v5/boards/${BOARD_ID}`)
        for (const call of calls) {
            expect(headerOf(call, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
            expect(headerOf(call, 'user-agent')).toBe('Postdot/0.1')
        }
    })

    it('rejects an invalid token or board ID without a request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createPinterestPublisher({ fetcher })

        await expect(
            publisher.verifyConnection({ accessToken: 'two words', boardId: BOARD_ID })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        await expect(
            publisher.verifyConnection({ accessToken: ACCESS_TOKEN, boardId: 'bad board' })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(calls).toHaveLength(0)
    })

    it('classifies unauthorized, forbidden and missing board responses', async () => {
        const unauthorized = recordingFetcher([pinError(401, 'Invalid token')])
        await expect(
            createPinterestPublisher({ fetcher: unauthorized.fetcher }).verifyConnection({
                accessToken: ACCESS_TOKEN,
                boardId: BOARD_ID,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'unauthorized' },
        })

        const forbidden = recordingFetcher([
            Response.json({ username: 'postdot' }),
            pinError(403, 'Forbidden'),
        ])
        await expect(
            createPinterestPublisher({ fetcher: forbidden.fetcher }).verifyConnection({
                accessToken: ACCESS_TOKEN,
                boardId: BOARD_ID,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'forbidden' },
        })

        const missing = recordingFetcher([
            Response.json({ username: 'postdot' }),
            pinError(404, 'Board not found'),
        ])
        await expect(
            createPinterestPublisher({ fetcher: missing.fetcher }).verifyConnection({
                accessToken: ACCESS_TOKEN,
                boardId: BOARD_ID,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'not_found' },
        })
    })

    it('maps rate limiting with Retry-After to a retryable failure', async () => {
        const { fetcher } = recordingFetcher([
            pinError(429, 'Too many requests', { 'retry-after': '2' }),
        ])
        const result = await createPinterestPublisher({ fetcher }).verifyConnection({
            accessToken: ACCESS_TOKEN,
            boardId: BOARD_ID,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: expect.stringContaining('2000 milliseconds'),
            },
        })
    })

    it('treats a malformed account response as retryable', async () => {
        const { fetcher } = recordingFetcher([Response.json({ account_type: 'PERSONAL' })])
        await expect(
            createPinterestPublisher({ fetcher }).verifyConnection({
                accessToken: ACCESS_TOKEN,
                boardId: BOARD_ID,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'invalid_response' },
        })
    })
})

describe('Pinterest pin publishing', () => {
    it('creates a single-image pin and returns its canonical URL', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: '123456789', board_id: BOARD_ID, title: 'A Postdot pin' }),
        ])
        const publisher = createPinterestPublisher({ fetcher })

        const result = await publisher.publishPin(
            publishInput({
                description: 'A short description',
                link: 'https://example.com/pin',
                altText: 'A red chair',
            })
        )

        expect(result).toEqual({
            type: 'published',
            externalId: '123456789',
            externalUrl: 'https://www.pinterest.com/pin/123456789/',
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe('https://api.pinterest.com/v5/pins')
        expect(headerOf(calls[0]!, 'authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
        expect(bodyOf(calls[0]!)).toEqual({
            board_id: BOARD_ID,
            title: 'A Postdot pin',
            description: 'A short description',
            link: 'https://example.com/pin',
            alt_text: 'A red chair',
            media_source: { source_type: 'image_url', url: IMAGE_URL },
        })
    })

    it('creates a carousel pin from multiple image URLs', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ id: '42' })])
        const publisher = createPinterestPublisher({ fetcher })
        const urls = ['https://cdn.example.com/one.png', 'https://cdn.example.com/two.png']

        const result = await publisher.publishPin(
            publishInput({ media: { kind: 'multiple_image_urls', urls } })
        )

        expect(result).toMatchObject({ type: 'published', externalId: '42' })
        expect(bodyOf(calls[0]!).media_source).toEqual({
            source_type: 'multiple_image_urls',
            items: urls.map(url => ({ url })),
        })
    })

    it('supports base64 image and video media sources', async () => {
        const base64 = recordingFetcher([Response.json({ id: '7' })])
        await expect(
            createPinterestPublisher({ fetcher: base64.fetcher }).publishPin(
                publishInput({
                    media: {
                        kind: 'image_base64',
                        contentType: 'image/png',
                        data: 'aGVsbG8=',
                    },
                })
            )
        ).resolves.toMatchObject({ type: 'published', externalId: '7' })
        expect(bodyOf(base64.calls[0]!).media_source).toEqual({
            source_type: 'image_base64',
            content_type: 'image/png',
            data: 'aGVsbG8=',
        })

        const video = recordingFetcher([Response.json({ id: '8' })])
        await expect(
            createPinterestPublisher({ fetcher: video.fetcher }).publishPin(
                publishInput({ media: { kind: 'video_id', videoId: '987654321' } })
            )
        ).resolves.toMatchObject({ type: 'published', externalId: '8' })
        expect(bodyOf(video.calls[0]!).media_source).toEqual({
            source_type: 'video_id',
            video_id: '987654321',
        })
    })

    it('rejects invalid pin content before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createPinterestPublisher({ fetcher })

        for (const overrides of [
            { title: ' ' },
            { title: 'x'.repeat(101) },
            { description: 'x'.repeat(801) },
            { description: '   ' },
            { altText: 'x'.repeat(501) },
            { link: 'http://example.com/pin' },
            { link: 'https://user:pass@example.com/pin' },
            { media: { kind: 'image_url', url: 'http://cdn.example.com/a.png' } },
            { media: { kind: 'multiple_image_urls', urls: [] } },
            {
                media: {
                    kind: 'multiple_image_urls',
                    urls: Array.from({ length: 6 }, () => IMAGE_URL),
                },
            },
        ]) {
            await expect(publisher.publishPin(publishInput(overrides))).resolves.toMatchObject({
                type: 'permanent_failure',
                code: 'invalid_content',
            })
        }
        expect(calls).toHaveLength(0)
    })

    it('maps a rejected pin to invalid_content with a token-free summary', async () => {
        const { fetcher } = recordingFetcher([
            pinError(400, `Bad media for token ${ACCESS_TOKEN} provided`),
        ])
        const result = await createPinterestPublisher({ fetcher }).publishPin(publishInput())
        expect(result.type).toBe('permanent_failure')
        if (result.type === 'permanent_failure') {
            expect(result.code).toBe('invalid_content')
            expect(result.errorMessage).toContain('Bad media')
            expect(result.errorMessage).not.toContain(ACCESS_TOKEN)
        }
    })

    it('classifies a server error after publish as ambiguous', async () => {
        const { fetcher } = recordingFetcher([pinError(500, 'Internal error')])
        await expect(
            createPinterestPublisher({ fetcher }).publishPin(publishInput())
        ).resolves.toMatchObject({ type: 'ambiguous', code: 'provider_failure' })
    })

    it('classifies a network failure after publish as ambiguous', async () => {
        const fetcher: PinterestFetcher = async () => {
            throw new Error('connection reset')
        }
        await expect(
            createPinterestPublisher({ fetcher }).publishPin(publishInput())
        ).resolves.toMatchObject({ type: 'ambiguous', code: 'network_failure' })
    })

    it('flags a pin response without an identifier as ambiguous', async () => {
        const { fetcher } = recordingFetcher([Response.json({ board_id: BOARD_ID })])
        await expect(
            createPinterestPublisher({ fetcher }).publishPin(publishInput())
        ).resolves.toMatchObject({ type: 'ambiguous', code: 'missing_pin_id' })
    })

    it('caps oversized publish responses instead of buffering them', async () => {
        const huge = new Response('x'.repeat(70_000), {
            headers: { 'content-type': 'application/json' },
        })
        const { fetcher } = recordingFetcher([huge])
        await expect(
            createPinterestPublisher({ fetcher }).publishPin(publishInput())
        ).resolves.toMatchObject({ type: 'ambiguous', code: 'unexpected_response' })
    })
})
