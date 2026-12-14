import { describe, expect, test } from 'bun:test'

import type { TikTokFetcher } from './errors'
import {
    createTikTokPublisher,
    isTikTokMediaUrl,
    normalizeTikTokPostOptions,
    planTikTokVideoChunks,
    type TikTokCreatorInfo,
} from './publisher'

const creatorInfoBody = {
    data: {
        max_video_post_duration_sec: 600,
        privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
        comment_disabled: false,
        duet_disabled: true,
        stitch_disabled: false,
    },
    error: { code: 'ok', message: '' },
}

function makePublisher(respond: (url: URL, init: RequestInit) => Response | Promise<Response>) {
    const calls: { url: URL; init: RequestInit }[] = []
    const fetcher: TikTokFetcher = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        calls.push({ url, init: init ?? {} })
        return respond(url, init ?? {})
    }
    return { publisher: createTikTokPublisher({ fetcher }), calls }
}

describe('readCreatorInfo', () => {
    test('parses creator restrictions', async () => {
        const { publisher, calls } = makePublisher(() => Response.json(creatorInfoBody))
        const result = await publisher.readCreatorInfo({ accessToken: 'token-1' })
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.value.maxVideoPostDurationSeconds).toBe(600)
            expect(result.value.privacyLevelOptions).toEqual(['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])
            expect(result.value.duetDisabled).toBe(true)
        }
        expect(calls[0]!.url.pathname).toBe('/v2/post/publish/creator_info/query/')
        expect(JSON.parse(String(calls[0]!.init.body))).toEqual({})
    })

    test('classifies rate limiting with a retry delay', async () => {
        const { publisher } = makePublisher(
            () =>
                new Response(JSON.stringify({ error: { code: 'rate_limit_exceeded' } }), {
                    status: 429,
                    headers: { 'retry-after': '45' },
                })
        )
        const result = await publisher.readCreatorInfo({ accessToken: 'token-1' })
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.outcome.code).toBe('rate_limited')
            expect(result.outcome.type).toBe('retryable_failure')
        }
    })
})

describe('normalizeTikTokPostOptions', () => {
    const creator: TikTokCreatorInfo = {
        maxVideoPostDurationSeconds: 600,
        privacyLevelOptions: ['SELF_ONLY'],
        commentDisabled: false,
        duetDisabled: true,
        stitchDisabled: false,
    }

    test('rejects a privacy level the creator cannot use', () => {
        const result = normalizeTikTokPostOptions({ privacyLevel: 'PUBLIC_TO_EVERYONE' }, creator)
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.outcome.code).toBe('invalid_content')
    })

    test('does not let an explicit false override a creator-level disable', () => {
        const result = normalizeTikTokPostOptions(
            { privacyLevel: 'SELF_ONLY', disableDuet: false, disableComment: false },
            creator
        )
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.value.disableDuet).toBe(true)
            expect(result.value.disableComment).toBe(false)
        }
    })

    test('forces creator-disabled interactions on', () => {
        const result = normalizeTikTokPostOptions({ privacyLevel: 'SELF_ONLY' }, creator)
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.value.disableDuet).toBe(true)
    })
})

describe('initVideoPublish', () => {
    test('pulls a video from a public URL with post options', async () => {
        const { publisher, calls } = makePublisher(() =>
            Response.json({
                data: { publish_id: 'publish-123' },
                error: { code: 'ok', message: '' },
            })
        )
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: {
                title: 'Launch film',
                privacyLevel: 'SELF_ONLY',
                disableComment: true,
                brandContentToggle: false,
                isAigc: true,
            },
            source: { kind: 'pull_from_url', videoUrl: 'https://cdn.example.test/video.mp4' },
        })
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.value.publishId).toBe('publish-123')
        const body = JSON.parse(String(calls[0]!.init.body)) as {
            post_info: Record<string, unknown>
            source_info: Record<string, unknown>
        }
        expect(calls[0]!.url.pathname).toBe('/v2/post/publish/video/init/')
        expect(body.source_info).toEqual({
            source: 'PULL_FROM_URL',
            video_url: 'https://cdn.example.test/video.mp4',
        })
        expect(body.post_info.privacy_level).toBe('SELF_ONLY')
        expect(body.post_info.disable_comment).toBe(true)
        expect(body.post_info.is_aigc).toBe(true)
        expect(body.post_info.brand_content_toggle).toBe(false)
    })

    test('starts a chunked file upload with sizes', async () => {
        const { publisher, calls } = makePublisher(() =>
            Response.json({
                data: {
                    publish_id: 'publish-456',
                    upload_url: 'https://upload.example.test/session/abc',
                },
                error: { code: 'ok', message: '' },
            })
        )
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: { privacyLevel: 'PUBLIC_TO_EVERYONE' },
            source: {
                kind: 'file_upload',
                videoSize: 25_000_000,
                chunkSize: 10_000_000,
                totalChunkCount: 2,
            },
        })
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.value.uploadUrl).toContain('upload.example.test')
        const body = JSON.parse(String(calls[0]!.init.body)) as {
            source_info: Record<string, unknown>
        }
        expect(body.source_info).toEqual({
            source: 'FILE_UPLOAD',
            video_size: 25_000_000,
            chunk_size: 10_000_000,
            total_chunk_count: 2,
        })
    })

    test('rejects a private video URL without calling TikTok', async () => {
        let called = false
        const { publisher } = makePublisher(() => {
            called = true
            return Response.json({})
        })
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: { privacyLevel: 'SELF_ONLY' },
            source: { kind: 'pull_from_url', videoUrl: 'https://127.0.0.1/video.mp4' },
        })
        expect(result.ok).toBe(false)
        expect(called).toBe(false)
        if (!result.ok) expect(result.outcome.code).toBe('invalid_input')
    })

    test('treats a lost init response on a write as ambiguous', async () => {
        const { publisher } = makePublisher(() => {
            throw new Error('network lost')
        })
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: { privacyLevel: 'SELF_ONLY' },
            source: { kind: 'pull_from_url', videoUrl: 'https://cdn.example.test/video.mp4' },
        })
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.outcome.type).toBe('ambiguous')
            expect(result.outcome.code).toBe('ambiguous')
        }
    })
})

describe('uploadVideoChunk', () => {
    test('uploads a chunk with a content range', async () => {
        const { publisher, calls } = makePublisher(() => new Response(null, { status: 200 }))
        const chunk = new Uint8Array(4)
        const result = await publisher.uploadVideoChunk({
            uploadUrl: 'https://upload.example.test/session/abc',
            chunk,
            start: 10,
            totalSize: 14,
        })
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.value.nextOffset).toBe(14)
        const headers = new Headers(calls[0]!.init.headers)
        expect(headers.get('content-range')).toBe('bytes 10-13/14')
        expect(headers.get('content-length')).toBe('4')
        expect(calls[0]!.init.method).toBe('PUT')
    })

    test('classifies a rejected chunk as invalid content', async () => {
        const { publisher } = makePublisher(() =>
            Response.json({ error: { code: 'invalid_param' } }, { status: 400 })
        )
        const result = await publisher.uploadVideoChunk({
            uploadUrl: 'https://upload.example.test/session/abc',
            chunk: new Uint8Array(4),
            start: 0,
            totalSize: 4,
        })
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.outcome.code).toBe('invalid_content')
    })
})

describe('photo publishing', () => {
    test('direct-posts photos pulled from URLs', async () => {
        const { publisher, calls } = makePublisher(() =>
            Response.json({
                data: { publish_id: 'publish-photo-1' },
                error: { code: 'ok', message: '' },
            })
        )
        const result = await publisher.initPhotoPublish({
            accessToken: 'token-1',
            post: { title: 'Carousel', description: 'Two frames', privacyLevel: 'SELF_ONLY' },
            source: {
                kind: 'pull_from_url',
                photoImages: [
                    'https://cdn.example.test/one.jpg',
                    'https://cdn.example.test/two.jpg',
                ],
            },
        })
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.value.publishId).toBe('publish-photo-1')
            expect(result.value.postMode).toBe('DIRECT_POST')
        }
        const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>
        expect(calls[0]!.url.pathname).toBe('/v2/post/publish/content/init/')
        expect(body.media_type).toBe('PHOTO')
        expect(body.post_mode).toBe('DIRECT_POST')
        expect(body.photo_images).toEqual([
            'https://cdn.example.test/one.jpg',
            'https://cdn.example.test/two.jpg',
        ])
    })

    test('starts a media upload and uploads photo files', async () => {
        const { publisher, calls } = makePublisher((url, init) => {
            if (init.method === 'PUT') return new Response(null, { status: 200 })
            return Response.json({
                data: {
                    publish_id: 'publish-photo-2',
                    upload_url: 'https://upload.example.test/photos/abc',
                },
                error: { code: 'ok', message: '' },
            })
        })
        const initResult = await publisher.initPhotoPublish({
            accessToken: 'token-1',
            post: { privacyLevel: 'SELF_ONLY', isAigc: false },
            source: { kind: 'media_upload' },
        })
        expect(initResult.ok).toBe(true)
        if (!initResult.ok || !initResult.value.uploadUrl) throw new Error('expected upload url')
        const upload = await publisher.uploadPhotoMedia({
            uploadUrl: initResult.value.uploadUrl,
            photos: [
                {
                    fileName: 'one.jpg',
                    bytes: new Uint8Array([1, 2, 3]),
                    contentType: 'image/jpeg',
                },
                { fileName: 'two.jpg', bytes: new Uint8Array([4, 5]), contentType: 'image/jpeg' },
            ],
        })
        expect(upload.ok).toBe(true)
        const putCall = calls.find(call => call.init.method === 'PUT')
        expect(putCall).toBeDefined()
        const form = putCall!.init.body as FormData
        expect(form.get('photo_1')).toBeInstanceOf(Blob)
        expect(form.get('photo_2')).toBeInstanceOf(Blob)
    })
})

describe('fetchPublishStatus', () => {
    test('maps TikTok publish statuses', async () => {
        for (const [raw, expected] of [
            ['PROCESSING_DOWNLOAD', 'processing_download'],
            ['PROCESSING_UPLOAD', 'processing_upload'],
            ['PROCESSING', 'processing'],
            ['PUBLISH_COMPLETE', 'publish_complete'],
            ['SEND_TO_USER_INBOX', 'send_to_user_inbox'],
            ['FAIL', 'fail'],
        ] as const) {
            const { publisher } = makePublisher(() =>
                Response.json({
                    data: {
                        publish_id: 'publish-1',
                        status: raw,
                        fail_reason: raw === 'FAIL' ? 'bad_video' : undefined,
                    },
                    error: { code: 'ok', message: '' },
                })
            )
            const result = await publisher.fetchPublishStatus({
                accessToken: 'token-1',
                publishId: 'publish-1',
            })
            expect(result.ok).toBe(true)
            if (result.ok) expect(result.value.status).toBe(expected)
        }
    })
})

describe('isTikTokMediaUrl', () => {
    test('accepts public HTTPS URLs and rejects local or credential URLs', () => {
        expect(isTikTokMediaUrl('https://cdn.example.test/a.mp4?sig=1')).toBe(true)
        expect(isTikTokMediaUrl('http://cdn.example.test/a.mp4')).toBe(false)
        expect(isTikTokMediaUrl('https://user:pass@cdn.example.test/a.mp4')).toBe(false)
        expect(isTikTokMediaUrl('https://localhost/a.mp4')).toBe(false)
        expect(isTikTokMediaUrl('https://192.168.1.4/a.mp4')).toBe(false)
        expect(isTikTokMediaUrl('https://[::1]/a.mp4')).toBe(false)
        expect(isTikTokMediaUrl('https://cdn.example.test/a.mp4#frag')).toBe(false)
        expect(isTikTokMediaUrl('not a url')).toBe(false)
    })
})

describe('planTikTokVideoChunks', () => {
    test('uses floor division so the final chunk absorbs the remainder', () => {
        const mib = 1024 * 1024
        const plan = planTikTokVideoChunks(21 * mib, 10 * mib)
        expect(plan.totalChunkCount).toBe(2)
        expect(plan.chunks).toEqual([
            { start: 0, size: 10 * mib },
            { start: 10 * mib, size: 11 * mib },
        ])
    })

    test('uploads at or below one chunk as a single chunk', () => {
        const plan = planTikTokVideoChunks(5 * 1024 * 1024, 10 * 1024 * 1024)
        expect(plan.totalChunkCount).toBe(1)
        expect(plan.chunks).toEqual([{ start: 0, size: 5 * 1024 * 1024 }])
    })

    test('rejects multi-chunk plans below the 5 MiB minimum', () => {
        expect(() => planTikTokVideoChunks(20 * 1024 * 1024, 1024 * 1024)).toThrow(RangeError)
    })
})

describe('video captions', () => {
    test('sends the description as the video title up to 2200 characters', async () => {
        const { publisher, calls } = makePublisher(() =>
            Response.json({
                data: { publish_id: 'publish-caption-1' },
                error: { code: 'ok', message: '' },
            })
        )
        const caption = 'x'.repeat(2200)
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: { description: caption, privacyLevel: 'SELF_ONLY' },
            source: { kind: 'pull_from_url', videoUrl: 'https://cdn.example.test/video.mp4' },
        })
        expect(result.ok).toBe(true)
        const body = JSON.parse(String(calls[0]!.init.body)) as {
            post_info: Record<string, unknown>
        }
        expect(body.post_info.title).toBe(caption)
    })

    test('combines title and description into the video caption', async () => {
        const { publisher, calls } = makePublisher(() =>
            Response.json({
                data: { publish_id: 'publish-caption-2' },
                error: { code: 'ok', message: '' },
            })
        )
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: { title: 'Launch', description: 'Details', privacyLevel: 'SELF_ONLY' },
            source: { kind: 'pull_from_url', videoUrl: 'https://cdn.example.test/video.mp4' },
        })
        expect(result.ok).toBe(true)
        const body = JSON.parse(String(calls[0]!.init.body)) as {
            post_info: Record<string, unknown>
        }
        expect(body.post_info.title).toBe('Launch\nDetails')
    })

    test('rejects a video caption over 2200 characters without calling TikTok', async () => {
        let called = false
        const { publisher } = makePublisher(() => {
            called = true
            return Response.json({})
        })
        const result = await publisher.initVideoPublish({
            accessToken: 'token-1',
            post: { description: 'x'.repeat(2201), privacyLevel: 'SELF_ONLY' },
            source: { kind: 'pull_from_url', videoUrl: 'https://cdn.example.test/video.mp4' },
        })
        expect(result.ok).toBe(false)
        expect(called).toBe(false)
    })
})

describe('uploadVideoChunk content type', () => {
    test('sends the Mov content type for QuickTime chunks', async () => {
        const { publisher, calls } = makePublisher(() => new Response(null, { status: 200 }))
        const result = await publisher.uploadVideoChunk({
            uploadUrl: 'https://upload.example.test/session/abc',
            chunk: new Uint8Array(4),
            start: 0,
            totalSize: 4,
            contentType: 'video/quicktime',
        })
        expect(result.ok).toBe(true)
        expect(new Headers(calls[0]!.init.headers).get('content-type')).toBe('video/quicktime')
    })
})
