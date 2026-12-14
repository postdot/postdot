import { describe, expect, it } from 'bun:test'

import type { ThreadsFetcher } from './contract'
import { createThreadsPublisher } from './publisher'

const USER_ID = '17841400008460056'
const TOKEN = 'threads-access-token-value'
const IMAGE_URL = 'https://media.example.com/photo.jpg?signature=abc'
const VIDEO_URL = 'https://media.example.com/clip.mp4'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: ThreadsFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function metaError(status: number, code: number, message = 'Meta rejected it'): Response {
    return Response.json({ error: { message, type: 'OAuthException', code } }, { status })
}

function headerOf(call: RecordedCall, name: string): string {
    return new Headers(call.init?.headers).get(name) ?? ''
}

function bodyParams(call: RecordedCall): URLSearchParams {
    return new URLSearchParams(String(call.init?.body ?? ''))
}

function publisher(fetcher: ThreadsFetcher) {
    return createThreadsPublisher({ fetcher, pollIntervalMs: 0, sleep: async () => {} })
}

describe('Threads verification', () => {
    it('reads the account from /me with a bearer header', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                id: USER_ID,
                username: 'postdot',
                name: 'Postdot',
                threads_profile_picture_url: 'https://media.example.com/avatar.jpg',
            }),
        ])
        const result = await publisher(fetcher).verifyConnection({ accessToken: TOKEN })
        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: USER_ID,
                username: 'postdot',
                name: 'Postdot',
                profilePictureUrl: 'https://media.example.com/avatar.jpg',
            },
        })
        expect(calls[0]!.url).toContain('graph.threads.net/v1.0/me?fields=')
        expect(headerOf(calls[0]!, 'authorization')).toBe(`Bearer ${TOKEN}`)
        expect(calls[0]!.url).not.toContain(TOKEN)
    })

    it('maps OAuth code 190 to unauthorized and permission codes to forbidden', async () => {
        const expired = recordingFetcher([metaError(400, 190, 'Session has expired')])
        const expiredResult = await publisher(expired.fetcher).verifyConnection({
            accessToken: TOKEN,
        })
        expect(expiredResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'unauthorized' },
        })

        const denied = recordingFetcher([metaError(403, 200, 'Requires threads_content_publish')])
        const deniedResult = await publisher(denied.fetcher).verifyConnection({
            accessToken: TOKEN,
        })
        expect(deniedResult).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'forbidden' },
        })
    })

    it('maps throttling to a retryable rate_limited outcome', async () => {
        const { fetcher } = recordingFetcher([metaError(429, 4, 'Too many calls')])
        const result = await publisher(fetcher).verifyConnection({ accessToken: TOKEN })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'rate_limited' },
        })
    })

    it('rejects an invalid token without a request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const result = await publisher(fetcher).verifyConnection({ accessToken: 'has space' })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(calls).toHaveLength(0)
    })
})

describe('Threads text publishing', () => {
    it('creates a TEXT container then publishes it', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: '18012345678900001' }),
            Response.json({ id: '18123456789000001' }),
        ])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'Hello Threads',
            replyControl: 'MENTIONED_ONLY',
        })
        expect(result).toEqual({ type: 'published', externalId: '18123456789000001' })
        expect(calls).toHaveLength(2)
        expect(calls[0]!.url).toContain(`/${USER_ID}/threads`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(bodyParams(calls[0]!).get('media_type')).toBe('TEXT')
        expect(bodyParams(calls[0]!).get('text')).toBe('Hello Threads')
        expect(bodyParams(calls[0]!).get('reply_control')).toBe('MENTIONED_ONLY')
        expect(calls[1]!.url).toContain(`/${USER_ID}/threads_publish`)
        expect(bodyParams(calls[1]!).get('creation_id')).toBe('18012345678900001')
    })

    it('rejects text over 500 characters and empty posts before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const long = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'x'.repeat(501),
        })
        expect(long).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        const empty = await publisher(fetcher).publishPost({ userId: USER_ID, accessToken: TOKEN })
        expect(empty).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('treats a lost publish acknowledgement as ambiguous', async () => {
        const { fetcher } = recordingFetcher([Response.json({ id: '18012345678900001' })])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'Hello',
        })
        expect(result).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
    })

    it('maps a structured publish rejection to invalid_content', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ id: '18012345678900001' }),
            metaError(400, 100, 'Invalid parameter'),
        ])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'Hello',
        })
        expect(result).toMatchObject({ type: 'permanent_failure', code: 'invalid_content' })
    })
})

describe('Threads media publishing', () => {
    it('polls an image container until FINISHED, then publishes', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: '18012345678900002' }),
            Response.json({ id: '18012345678900002', status: 'IN_PROGRESS' }),
            Response.json({ id: '18012345678900002', status: 'FINISHED' }),
            Response.json({ id: '18123456789000002' }),
        ])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'A photo',
            media: [{ kind: 'image', url: IMAGE_URL, altText: 'A sunset' }],
        })
        expect(result).toEqual({ type: 'published', externalId: '18123456789000002' })
        expect(bodyParams(calls[0]!).get('media_type')).toBe('IMAGE')
        expect(bodyParams(calls[0]!).get('image_url')).toBe(IMAGE_URL)
        expect(bodyParams(calls[0]!).get('alt_text')).toBe('A sunset')
        expect(calls[1]!.url).toContain('/18012345678900002?fields=')
        expect(bodyParams(calls[3]!).get('creation_id')).toBe('18012345678900002')
    })

    it('creates a video container with video_url', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: '18012345678900003' }),
            Response.json({ id: '18012345678900003', status: 'FINISHED' }),
            Response.json({ id: '18123456789000003' }),
        ])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            media: [{ kind: 'video', url: VIDEO_URL }],
        })
        expect(result).toEqual({ type: 'published', externalId: '18123456789000003' })
        expect(bodyParams(calls[0]!).get('media_type')).toBe('VIDEO')
        expect(bodyParams(calls[0]!).get('video_url')).toBe(VIDEO_URL)
    })

    it('fails permanently when a container errors', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ id: '18012345678900004' }),
            Response.json({ id: '18012345678900004', status: 'ERROR' }),
        ])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            media: [{ kind: 'image', url: IMAGE_URL }],
        })
        expect(result).toMatchObject({ type: 'permanent_failure', code: 'invalid_content' })
    })

    it('publishes a carousel from prepared child containers', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: '18000000000000011' }),
            Response.json({ id: '18000000000000011', status: 'FINISHED' }),
            Response.json({ id: '18000000000000012' }),
            Response.json({ id: '18000000000000012', status: 'FINISHED' }),
            Response.json({ id: '18000000000000014' }),
            Response.json({ id: '18000000000000014', status: 'FINISHED' }),
            Response.json({ id: '18000000000000013' }),
            Response.json({ id: '18000000000000013', status: 'FINISHED' }),
            Response.json({ id: '18123456789000004' }),
        ])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'Three slides',
            media: [
                { kind: 'image', url: IMAGE_URL },
                { kind: 'video', url: VIDEO_URL },
                { kind: 'image', url: 'https://media.example.com/second.jpg' },
            ],
        })
        expect(result).toEqual({ type: 'published', externalId: '18123456789000004' })
        expect(bodyParams(calls[0]!).get('is_carousel_item')).toBe('true')
        expect(bodyParams(calls[2]!).get('media_type')).toBe('VIDEO')
        expect(bodyParams(calls[6]!).get('media_type')).toBe('CAROUSEL')
        expect(bodyParams(calls[6]!).get('children')).toBe(
            '18000000000000011,18000000000000012,18000000000000014'
        )
        expect(bodyParams(calls[8]!).get('creation_id')).toBe('18000000000000013')
    })

    it('rejects private media URLs before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const result = await publisher(fetcher).publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            media: [{ kind: 'image', url: 'https://127.0.0.1/photo.jpg' }],
        })
        expect(result).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('reports container_not_ready when polling is exhausted', async () => {
        const responses = [
            Response.json({ id: '18012345678900005' }),
            ...Array.from({ length: 3 }, () =>
                Response.json({ id: '18012345678900005', status: 'IN_PROGRESS' })
            ),
        ]
        const { fetcher } = recordingFetcher(responses)
        const limited = createThreadsPublisher({
            fetcher,
            pollIntervalMs: 0,
            maxPollAttempts: 3,
            sleep: async () => {},
        })
        const result = await limited.publishPost({
            userId: USER_ID,
            accessToken: TOKEN,
            media: [{ kind: 'image', url: IMAGE_URL }],
        })
        expect(result).toMatchObject({ type: 'retryable_failure', code: 'container_not_ready' })
    })
})

describe('Threads container primitives', () => {
    it('reads container status without publishing', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: '18012345678900009', status: 'FINISHED' }),
        ])
        const result = await publisher(fetcher).readContainerStatus({
            accessToken: TOKEN,
            containerId: '18012345678900009',
        })
        expect(result).toEqual({
            kind: 'success',
            value: { containerId: '18012345678900009', status: 'finished' },
        })
        expect(calls).toHaveLength(1)
    })

    it('never accepts the container identity as the published identity', async () => {
        const { fetcher } = recordingFetcher([Response.json({ id: '18012345678900010' })])
        const result = await publisher(fetcher).publishContainer({
            userId: USER_ID,
            accessToken: TOKEN,
            containerId: '18012345678900010',
        })
        expect(result).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })
    })
})
