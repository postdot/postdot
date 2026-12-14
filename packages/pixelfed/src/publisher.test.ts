import { describe, expect, it } from 'bun:test'

import {
    PIXELFED_MEDIA_UPLOAD_TIMEOUT_MS,
    createPixelfedPublisher,
    type PixelfedFetcher,
} from './index'

const INSTANCE_URL = 'https://photos.example.test'
const ACCESS_TOKEN = 'pixelfed-access-token'

interface Recorded {
    readonly url: string
    readonly init: RequestInit
    /** The request body as the outbound fetcher consumes it. */
    readonly body: string | null
}

function recorder(responses: readonly (Response | Error)[]) {
    const requests: Recorded[] = []
    const fetcher: PixelfedFetcher = async (input, init) => {
        const requestBody = init?.body
        const body =
            requestBody instanceof ReadableStream ? await new Response(requestBody).text() : null
        requests.push({ url: String(input), init: init ?? {}, body })
        const next = responses[requests.length - 1]
        if (next === undefined) throw new Error('Unexpected Pixelfed request')
        if (next instanceof Error) throw next
        return next
    }
    return { fetcher, requests }
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function streamOf(text: string): ReadableStream<Uint8Array> {
    return new Blob([text]).stream()
}

const account = {
    id: '7',
    username: 'postdot',
    acct: 'postdot',
    display_name: 'Postdot Photos',
}

describe('Pixelfed account verification', () => {
    it('reads the account with a Bearer token from the installation origin', async () => {
        const { fetcher, requests } = recorder([json(account)])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.verifyAccount({
                instanceUrl: 'https://photos.example.test/',
                accessToken: ACCESS_TOKEN,
            })
        ).toEqual({
            kind: 'success',
            value: {
                accountId: '7',
                handle: 'postdot',
                displayName: 'Postdot Photos',
                instanceUrl: INSTANCE_URL,
            },
        })
        expect(requests).toHaveLength(1)
        expect(requests[0]!.url).toBe(`${INSTANCE_URL}/api/v1/accounts/verify_credentials`)
        expect(requests[0]!.init.method).toBe('GET')
        expect(requests[0]!.init.redirect).toBe('error')
        expect(requests[0]!.init.headers).toMatchObject({
            authorization: `Bearer ${ACCESS_TOKEN}`,
            accept: 'application/json',
        })
    })

    it('falls back to the username when the account has no display name', async () => {
        const { fetcher } = recorder([json({ id: 12, username: 'alice' })])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.verifyAccount({ instanceUrl: INSTANCE_URL, accessToken: ACCESS_TOKEN })
        ).toMatchObject({
            kind: 'success',
            value: { accountId: '12', handle: 'alice', displayName: 'alice' },
        })
    })

    it('rejects an invalid installation URL or token before any request', async () => {
        const { fetcher, requests } = recorder([])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.verifyAccount({
                instanceUrl: 'http://photos.example.test',
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(
            await publisher.verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: 'two words',
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(requests).toHaveLength(0)
    })

    it('classifies an unauthorized token and a missing API as permanent', async () => {
        const unauthorized = recorder([json({ error: 'Unauthorized' }, 401)])
        expect(
            await createPixelfedPublisher({ fetcher: unauthorized.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'unauthorized' },
        })

        const missing = recorder([json({ error: 'Not found' }, 404)])
        expect(
            await createPixelfedPublisher({ fetcher: missing.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'installation_not_found' },
        })
    })

    it('classifies a forbidden token and a rate limit', async () => {
        const forbidden = recorder([json({ error: 'Insufficient scope' }, 403)])
        expect(
            await createPixelfedPublisher({ fetcher: forbidden.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: {
                type: 'permanent_failure',
                code: 'forbidden',
                errorMessage: 'Insufficient scope',
            },
        })

        const limited = recorder([json({ error: 'Slow down' }, 429)])
        expect(
            await createPixelfedPublisher({ fetcher: limited.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'rate_limited', effectOccurred: false },
        })
    })

    it('treats a server failure as retryable and an invalid account as retryable', async () => {
        const failed = recorder([json({ error: 'boom' }, 500)])
        expect(
            await createPixelfedPublisher({ fetcher: failed.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })

        const invalid = recorder([json({ nothing: true })])
        expect(
            await createPixelfedPublisher({ fetcher: invalid.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'invalid_response' },
        })
    })

    it('classifies a timeout and a redirect for a read', async () => {
        const timeout = recorder([new DOMException('timed out', 'TimeoutError')])
        expect(
            await createPixelfedPublisher({ fetcher: timeout.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })

        const redirect = recorder([json({ error: 'moved' }, 301)])
        expect(
            await createPixelfedPublisher({ fetcher: redirect.fetcher }).verifyAccount({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })
})

describe('Pixelfed media upload', () => {
    it('uploads a streamed photo with its alternative text', async () => {
        const { fetcher, requests } = recorder([
            json({
                id: 'media-1',
                type: 'photo',
                url: 'https://photos.example.test/storage/media-1.jpg',
            }),
        ])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'image/jpeg',
                size: 5,
                filename: 'lake.jpg',
                accessibilityText: '  A calm lake  ',
                stream: streamOf('photo'),
            })
        ).toEqual({
            type: 'uploaded',
            remoteMediaId: 'media-1',
            remoteMediaUrl: 'https://photos.example.test/storage/media-1.jpg',
        })

        expect(requests).toHaveLength(1)
        expect(requests[0]!.url).toBe(`${INSTANCE_URL}/api/v1/media`)
        expect(requests[0]!.init.method).toBe('POST')
        expect(requests[0]!.init.headers).toMatchObject({
            authorization: `Bearer ${ACCESS_TOKEN}`,
            'content-length': expect.any(String),
        })
        const contentType = (requests[0]!.init.headers as Record<string, string>)['content-type']!
        expect(contentType).toStartWith('multipart/form-data; boundary=postdot-')
        const body = requests[0]!.body ?? ''
        expect(body).toContain('name="description"\r\n\r\nA calm lake\r\n')
        expect(body).toContain('name="file"; filename="lake.jpg"\r\nContent-Type: image/jpeg\r\n')
        expect(body).toContain('\r\n\r\nphoto\r\n')
        expect(body).toEndWith('--\r\n')
    })

    it('rejects media outside the portable limits before uploading', async () => {
        const { fetcher, requests } = recorder([])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'video/mp4',
                size: 129 * 1024 * 1024,
                filename: 'clip.mp4',
                accessibilityText: 'A clip',
                stream: streamOf(''),
            })
        ).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_input',
        })
        expect(
            await publisher.uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'application/zip',
                size: 10,
                filename: 'archive.zip',
                accessibilityText: '',
                stream: streamOf('zip'),
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(requests).toHaveLength(0)
    })

    it('classifies upload failures without leaking the token', async () => {
        const rejected = recorder([
            json({ error: `This file is too large for ${ACCESS_TOKEN}` }, 422),
        ])
        const outcome = await createPixelfedPublisher({
            fetcher: rejected.fetcher,
        }).uploadMedia({
            instanceUrl: INSTANCE_URL,
            accessToken: ACCESS_TOKEN,
            contentType: 'image/png',
            size: 7,
            filename: 'lake.png',
            accessibilityText: 'A lake',
            stream: streamOf('picture'),
        })
        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_content',
        })
        expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
        expect(JSON.stringify(outcome)).toContain('[redacted]')

        const failed = recorder([json({ error: 'boom' }, 503)])
        expect(
            await createPixelfedPublisher({ fetcher: failed.fetcher }).uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'image/png',
                size: 7,
                filename: 'lake.png',
                accessibilityText: 'A lake',
                stream: streamOf('picture'),
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })

        const noUrl = recorder([json({ id: 'media-2' })])
        expect(
            await createPixelfedPublisher({ fetcher: noUrl.fetcher }).uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'image/png',
                size: 7,
                filename: 'lake.png',
                accessibilityText: 'A lake',
                stream: streamOf('picture'),
            })
        ).toMatchObject({ type: 'ambiguous', code: 'missing_media_id' })
    })

    it('accepts a numeric media identifier', async () => {
        const { fetcher } = recorder([
            json({ id: 41, url: 'https://photos.example.test/storage/media-41.jpg' }),
        ])
        expect(
            await createPixelfedPublisher({ fetcher }).uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'image/jpeg',
                size: 5,
                filename: 'lake.jpg',
                accessibilityText: 'A lake',
                stream: streamOf('photo'),
            })
        ).toEqual({
            type: 'uploaded',
            remoteMediaId: '41',
            remoteMediaUrl: 'https://photos.example.test/storage/media-41.jpg',
        })
    })

    it('gives the upload its own longer budget than a read', async () => {
        expect(PIXELFED_MEDIA_UPLOAD_TIMEOUT_MS).toBe(180_000)
        // A 1 ms read budget would abort this 10 ms upload if both shared one timeout.
        const fetcher: PixelfedFetcher = async () => {
            await new Promise(resolve => setTimeout(resolve, 10))
            return json({
                id: 'media-1',
                url: 'https://photos.example.test/storage/media-1.jpg',
            })
        }
        expect(
            await createPixelfedPublisher({ fetcher, timeoutMs: 1 }).uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'video/mp4',
                size: 5,
                filename: 'clip.mp4',
                accessibilityText: 'A clip',
                stream: streamOf('video'),
            })
        ).toMatchObject({ type: 'uploaded', remoteMediaId: 'media-1' })
    })

    it('classifies an upload that outlives its own budget as a timeout', async () => {
        const fetcher: PixelfedFetcher = async (_input, init) => {
            const signal = init?.signal
            if (!signal) throw new Error('The upload request must carry a timeout signal')
            return await new Promise<Response>((_resolve, reject) => {
                signal.addEventListener(
                    'abort',
                    () => reject(new DOMException('aborted', 'TimeoutError')),
                    { once: true }
                )
            })
        }
        expect(
            await createPixelfedPublisher({ fetcher, mediaUploadTimeoutMs: 5 }).uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'video/mp4',
                size: 5,
                filename: 'clip.mp4',
                accessibilityText: 'A clip',
                stream: streamOf('video'),
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
    })

    it('classifies a lost upload connection as ambiguous', async () => {
        const { fetcher } = recorder([new TypeError('connection reset')])
        expect(
            await createPixelfedPublisher({ fetcher }).uploadMedia({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                contentType: 'image/png',
                size: 7,
                filename: 'lake.png',
                accessibilityText: 'A lake',
                stream: streamOf('picture'),
            })
        ).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
    })
})

describe('Pixelfed status creation', () => {
    it('publishes a photo post as a form body with its media ids', async () => {
        const { fetcher, requests } = recorder([
            json({
                id: 'status-9',
                url: 'https://photos.example.test/p/postdot/status-9',
            }),
        ])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1', 'media-2'],
                visibility: 'unlisted',
                sensitive: true,
                spoilerText: 'Scenery',
            })
        ).toEqual({
            type: 'published',
            externalId: 'status-9',
            externalUrl: 'https://photos.example.test/p/postdot/status-9',
        })

        expect(requests).toHaveLength(1)
        expect(requests[0]!.url).toBe(`${INSTANCE_URL}/api/v1/statuses`)
        expect(requests[0]!.init.method).toBe('POST')
        expect(requests[0]!.init.redirect).toBe('error')
        const body = requests[0]!.init.body as URLSearchParams
        expect(body.getAll('media_ids[]')).toEqual(['media-1', 'media-2'])
        expect(body.get('status')).toBe('A calm lake')
        expect(body.get('visibility')).toBe('unlisted')
        expect(body.get('sensitive')).toBe('true')
        expect(body.get('spoiler_text')).toBe('Scenery')
    })

    it('accepts a numeric status identifier', async () => {
        const { fetcher } = recorder([json({ id: 12, url: null })])
        expect(
            await createPixelfedPublisher({ fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toEqual({
            type: 'published',
            externalId: '12',
            externalUrl: `${INSTANCE_URL}/p/12`,
        })
    })

    it('omits unset options and defaults to public visibility', async () => {
        const { fetcher, requests } = recorder([json({ id: 'status-10' })])
        await createPixelfedPublisher({ fetcher }).publishStatus({
            instanceUrl: INSTANCE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'A calm lake',
            mediaIds: ['media-1'],
        })
        const body = requests[0]!.init.body as URLSearchParams
        expect(body.get('visibility')).toBe('public')
        expect(body.has('sensitive')).toBe(false)
        expect(body.has('spoiler_text')).toBe(false)
        expect(body.getAll('media_ids[]')).toEqual(['media-1'])
    })

    it('builds a postdot post URL when the response has no same-origin url', async () => {
        const { fetcher } = recorder([json({ id: 'status-11', url: 'https://elsewhere.test/p/1' })])
        expect(
            await createPixelfedPublisher({ fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toEqual({
            type: 'published',
            externalId: 'status-11',
            externalUrl: `${INSTANCE_URL}/p/status-11`,
        })
    })

    it('requires a caption and at least one media identifier', async () => {
        const { fetcher, requests } = recorder([])
        const publisher = createPixelfedPublisher({ fetcher })

        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: '   ',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: [],
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: Array.from({ length: 11 }, (_, index) => `media-${index}`),
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media 1'],
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
                visibility: 'direct' as never,
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
                spoilerText: '   ',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(requests).toHaveLength(0)
    })

    it('classifies rejected content, an expired token and an unknown outcome', async () => {
        const rejected = recorder([json({ error: 'media_ids is invalid' }, 422)])
        expect(
            await createPixelfedPublisher({ fetcher: rejected.fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_content',
            errorMessage: 'media_ids is invalid',
        })

        const expired = recorder([json({ error: 'The access token is invalid' }, 401)])
        expect(
            await createPixelfedPublisher({ fetcher: expired.fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'unauthorized' })

        const failed = recorder([json({ error: 'boom' }, 500)])
        expect(
            await createPixelfedPublisher({ fetcher: failed.fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })

        const missing = recorder([json({ url: 'https://photos.example.test/p/1' })])
        expect(
            await createPixelfedPublisher({ fetcher: missing.fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({ type: 'ambiguous', code: 'missing_status_id' })
    })

    it('classifies a lost post connection as ambiguous and a timeout as such', async () => {
        const network = recorder([new TypeError('connection reset')])
        expect(
            await createPixelfedPublisher({ fetcher: network.fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({ type: 'ambiguous', code: 'network_failure' })

        const timeout = recorder([new DOMException('timed out', 'TimeoutError')])
        expect(
            await createPixelfedPublisher({ fetcher: timeout.fetcher }).publishStatus({
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake',
                mediaIds: ['media-1'],
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
    })
})
