import { describe, expect, test } from 'bun:test'

import { createYouTubeUploadClient, youtubeUploadChunkBytes } from './upload'

const sessionUrl = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=session'
const videoId = 'abcdefghijk'
const channelId = 'UCabcdefghijklmnopqrstuv'
const metadata = {
    title: 'Release notes',
    description: 'Our new release',
    categoryId: '28',
    privacy: 'unlisted',
    madeForKids: false,
    containsSyntheticMedia: true,
} as const
const accessToken = 'test-token'
const byteSize = youtubeUploadChunkBytes + 4

const startInput = {
    accessToken,
    metadata,
    byteSize,
    notifySubscribers: false,
    expectedChannelId: channelId,
}

function channelResponse(id: string) {
    return Response.json({ items: [{ id, snippet: { title: 'Release notes' } }] })
}

function transport(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
    return createYouTubeUploadClient(async (input, init) => {
        if (typeof input !== 'string' || !init) throw new Error('Unexpected request')
        return handler(input, init)
    })
}

describe('YouTube resumable upload', () => {
    test('starts a session with explicit visibility and audience declarations', async () => {
        const client = transport((url, init) => {
            const parsed = new URL(url)
            if (parsed.pathname === '/youtube/v3/channels') return channelResponse(channelId)
            expect(parsed.searchParams.get('uploadType')).toBe('resumable')
            expect(parsed.searchParams.get('notifySubscribers')).toBe('false')
            expect(init.method).toBe('POST')
            expect(new Headers(init.headers).get('authorization')).toBe('Bearer test-token')
            expect(new Headers(init.headers).get('x-upload-content-length')).toBe(String(byteSize))
            expect(init.redirect).toBe('manual')
            expect(JSON.parse(String(init.body))).toEqual({
                snippet: {
                    title: metadata.title,
                    description: metadata.description,
                    categoryId: '28',
                },
                status: {
                    privacyStatus: 'unlisted',
                    selfDeclaredMadeForKids: false,
                    containsSyntheticMedia: true,
                },
            })
            return new Response(null, { headers: { location: sessionUrl } })
        })
        expect(await client.start(startInput)).toEqual({
            kind: 'started',
            sessionUrl,
        })
    })

    test('does not open a session when authorization resolves to another channel', async () => {
        const methods: (string | undefined)[] = []
        const client = transport((url, init) => {
            methods.push(init.method)
            expect(new URL(url).pathname).toBe('/youtube/v3/channels')
            return channelResponse('UC2222222222222222222222')
        })
        expect(await client.start(startInput)).toEqual({ kind: 'channel-mismatch' })
        expect(methods).toEqual([undefined])
    })

    test('rejects a foreign session URI before passing credentials to it', async () => {
        const url = sessionUrl.replace('www.googleapis.com', 'uploads.example.com')
        const client = transport(endpoint =>
            new URL(endpoint).pathname === '/youtube/v3/channels'
                ? channelResponse(channelId)
                : new Response(null, { headers: { location: url } })
        )
        expect(await client.start(startInput)).toEqual({ kind: 'invalid-session-response' })
        let calls = 0
        const resumedClient = transport(() => {
            calls++
            return new Response(null, { status: 308 })
        })
        expect(await resumedClient.probe({ accessToken, sessionUrl: url, byteSize })).toEqual({
            kind: 'unconfirmed',
        })
        expect(calls).toBe(0)
    })

    test('probes after a lost response and sends only the remaining byte range', async () => {
        const client = transport((url, init) => {
            expect(url).toBe(sessionUrl)
            const range = new Headers(init.headers).get('content-range')
            if (range === `bytes 0-${youtubeUploadChunkBytes - 1}/${byteSize}`) {
                throw new Error('Connection interrupted after Google accepted the chunk')
            }
            if (range === `bytes */${byteSize}`) {
                return new Response(null, {
                    status: 308,
                    headers: { range: `bytes=0-${youtubeUploadChunkBytes - 1}` },
                })
            }
            expect(range).toBe(`bytes ${youtubeUploadChunkBytes}-${byteSize - 1}/${byteSize}`)
            expect(init.body).toEqual(new Uint8Array([1, 2, 3, 4]))
            return Response.json(
                { id: videoId, snippet: { channelId }, status: { privacyStatus: 'private' } },
                { status: 201 }
            )
        })
        const input = { accessToken, sessionUrl, byteSize }
        expect(
            await client.transfer({
                ...input,
                offset: 0,
                chunk: new Uint8Array(youtubeUploadChunkBytes),
            })
        ).toEqual({ kind: 'unconfirmed' })
        const progress = await client.probe(input)
        expect(progress).toEqual({ kind: 'incomplete', nextOffset: youtubeUploadChunkBytes })
        if (progress.kind !== 'incomplete') throw new Error('Expected incomplete upload')
        expect(
            await client.transfer({
                ...input,
                offset: progress.nextOffset,
                chunk: new Uint8Array([1, 2, 3, 4]),
            })
        ).toEqual({ kind: 'complete', videoId, channelId, privacy: 'private' })
    })

    test('recovers the video ID even when the completion reply omits visibility', async () => {
        const client = transport(() => Response.json({ id: videoId }, { status: 201 }))
        expect(await client.probe({ accessToken, sessionUrl, byteSize })).toEqual({
            kind: 'complete',
            videoId,
            channelId: null,
            privacy: null,
        })
    })

    test('surfaces a lost session without starting a replacement', async () => {
        const methods: (string | undefined)[] = []
        const client = transport((_url, init) => {
            methods.push(init.method)
            return new Response(null, { status: 404 })
        })
        expect(await client.probe({ accessToken, sessionUrl, byteSize })).toEqual({
            kind: 'session-lost',
        })
        expect(methods).toEqual(['PUT'])
    })

    test('preserves retry direction even if the response body fails', async () => {
        const client = transport(
            () =>
                new Response(
                    new ReadableStream({
                        start(controller) {
                            controller.error(new Error('Synthetic transport body failure'))
                        },
                    }),
                    { status: 308, headers: { 'Retry-After': '12' } }
                )
        )
        expect(await client.probe({ accessToken, sessionUrl, byteSize })).toEqual({
            kind: 'incomplete',
            nextOffset: 0,
            retryAfterMs: 12_000,
        })
    })

    test('reports rejected credentials without reading the raw error body', async () => {
        const client = transport(() => new Response('provider diagnostic', { status: 401 }))
        expect(await client.probe({ accessToken, sessionUrl, byteSize })).toEqual({
            kind: 'rejected',
            reason: 'authentication',
        })
    })

    test.each([
        [401, 'invalidCredentials', { kind: 'rejected', reason: 'authentication' }],
        [403, 'quotaExceeded', { kind: 'throttled', reason: 'quota-exceeded', retryAfterMs: 2000 }],
        [403, 'insufficientPermissions', { kind: 'rejected', reason: 'forbidden' }],
        [
            400,
            'uploadLimitExceeded',
            { kind: 'throttled', reason: 'upload-limit-exceeded', retryAfterMs: 2000 },
        ],
        [503, 'unavailable', { kind: 'unconfirmed', retryAfterMs: 2000 }],
    ] as const)(
        'reports HTTP %s (%s) before creating an upload session',
        async (status, reason, result) => {
            const client = transport(url => {
                expect(new URL(url).pathname).toBe('/youtube/v3/channels')
                return Response.json(
                    { error: { errors: [{ reason }] } },
                    { status, headers: { 'Retry-After': '2' } }
                )
            })
            expect(await client.start(startInput)).toEqual(result)
        }
    )

    test('cancels oversized provider error bodies', async () => {
        let cancelled = false
        const client = transport(
            () =>
                new Response(
                    new ReadableStream({
                        start(controller) {
                            controller.enqueue(new Uint8Array(16 * 1024 + 1))
                        },
                        cancel() {
                            cancelled = true
                        },
                    }),
                    { status: 403 }
                )
        )
        expect(await client.probe({ accessToken, sessionUrl, byteSize })).toEqual({
            kind: 'rejected',
            reason: 'forbidden',
        })
        expect(cancelled).toBe(true)
    })

    test('does not continue from an unchanged offset after sending a chunk', async () => {
        const client = transport(() => new Response(null, { status: 308 }))
        expect(
            await client.transfer({
                accessToken,
                sessionUrl,
                byteSize,
                offset: 0,
                chunk: new Uint8Array(youtubeUploadChunkBytes),
            })
        ).toEqual({ kind: 'unconfirmed' })
    })

    test('ignores a server range beyond the chunk that was sent', async () => {
        const client = transport(
            () =>
                new Response(null, {
                    status: 308,
                    headers: { range: `bytes=0-${youtubeUploadChunkBytes}` },
                })
        )
        expect(
            await client.transfer({
                accessToken,
                sessionUrl,
                byteSize,
                offset: 0,
                chunk: new Uint8Array(youtubeUploadChunkBytes),
            })
        ).toEqual({ kind: 'unconfirmed' })
    })
})

describe('YouTube video processing', () => {
    const input = { accessToken, videoId, expectedChannelId: channelId }

    test.each([
        ['uploaded', { kind: 'processing', privacy: 'private' }],
        ['processed', { kind: 'processed', privacy: 'private' }],
        ['failed', { kind: 'failed', reason: 'codec' }],
        ['rejected', { kind: 'processing-rejected', reason: 'copyright' }],
        ['deleted', { kind: 'deleted' }],
    ] as const)(
        'reports the remote %s state and actual visibility',
        async (uploadStatus, result) => {
            const client = transport((url, init) => {
                const endpoint = new URL(url)
                expect(endpoint.searchParams.get('id')).toBe(videoId)
                expect(init.method).toBe('GET')
                return Response.json({
                    items: [
                        {
                            id: videoId,
                            snippet: { channelId },
                            status: {
                                uploadStatus,
                                privacyStatus: 'private',
                                failureReason: 'codec',
                                rejectionReason: 'copyright',
                            },
                        },
                    ],
                })
            })
            expect(await client.readVideoStatus(input)).toEqual(result)
        }
    )

    test('refuses to confirm processing for a different channel', async () => {
        const client = transport(() =>
            Response.json({
                items: [
                    {
                        id: videoId,
                        snippet: { channelId: 'UC2222222222222222222222' },
                        status: { uploadStatus: 'processed', privacyStatus: 'public' },
                    },
                ],
            })
        )
        expect(await client.readVideoStatus(input)).toEqual({ kind: 'channel-mismatch' })
    })
})
