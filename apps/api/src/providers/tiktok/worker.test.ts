import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import { tiktokPublishingScopes } from '@postdot/tiktok'

import type { BuiltInProviderExecutionInput } from '../../modules/workflow/providers/registry'
import type { TikTokPublishCheckpoint, TikTokPublishClaim } from './publish-checkpoints'
import { createTikTokProviderAdapter } from './worker'

const now = 1_800_000_000_000
const openId = 'open-id-1'

class FakeCheckpoints {
    checkpoint: TikTokPublishCheckpoint | null = null

    async read(_claim: TikTokPublishClaim) {
        return this.checkpoint
    }

    async startUpload(_claim: TikTokPublishClaim, publishId: string, uploadUrl: string) {
        if (this.checkpoint) return false
        this.checkpoint = {
            kind: 'uploading',
            publishId,
            uploadUrl,
            uploadedBytes: 0,
            createdAt: now,
        }
        return true
    }

    async recordProcessing(_claim: TikTokPublishClaim, publishId: string) {
        if (this.checkpoint) return false
        this.checkpoint = { kind: 'processing', publishId, createdAt: now }
        return true
    }

    async updateProgress(_claim: TikTokPublishClaim, uploadedBytes: number) {
        if (this.checkpoint?.kind !== 'uploading') return false
        this.checkpoint = { ...this.checkpoint, uploadedBytes }
        return true
    }

    async markProcessing(_claim: TikTokPublishClaim) {
        if (!this.checkpoint) return false
        this.checkpoint = {
            kind: 'processing',
            publishId: this.checkpoint.publishId,
            createdAt: now,
        }
        return true
    }

    async markComplete(_claim: TikTokPublishClaim) {
        if (!this.checkpoint) return false
        this.checkpoint = { kind: 'complete', publishId: this.checkpoint.publishId, createdAt: now }
        return true
    }

    async markFailed(_claim: TikTokPublishClaim) {
        if (!this.checkpoint) return false
        this.checkpoint = { kind: 'failed', publishId: this.checkpoint.publishId, createdAt: now }
        return true
    }
}

function pinnedMedia(bytes: Uint8Array, contentType: string, family: string) {
    return {
        id: 'execution-media-1',
        assetId: 'asset-1',
        representationId: 'representation-1',
        family,
        contentType,
        byteSize: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        storeId: 'store-1',
        objectKey: 'objects/asset-1',
    }
}

function streamOf(bytes: Uint8Array) {
    return new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(bytes)
            controller.close()
        },
    })
}

function makeInput(options: {
    media: ReturnType<typeof pinnedMedia>[]
    bytesByAsset: Map<string, Uint8Array>
    resolveMediaUrl?: BuiltInProviderExecutionInput['resolveMediaUrl']
    content?: Record<string, unknown>
}): BuiltInProviderExecutionInput {
    const mediaById = new Map(options.media.map(item => [item.assetId, item]))
    return {
        claimToken: 'claim-1',
        now,
        target: {
            projectId: 'project-1',
            jobId: 'job-1',
            executionRevisionId: 'revision-1',
            credentialId: 'credential-1',
            externalAccountId: openId,
            destination: { type: 'account', id: openId, name: 'Postdot' },
            content: options.content ?? { title: 'Launch', privacyLevel: 'SELF_ONLY' },
            media: options.media,
        },
        credentials: {
            withPublisherCredentialRefresh: async (
                _projectId: string,
                _credentialId: string,
                operation: (context: never) => Promise<unknown>
            ) =>
                operation({
                    credential: {
                        state: 'active',
                        externalAccountId: openId,
                        scopes: [...tiktokPublishingScopes],
                        expiresAt: now + 3_600_000,
                    },
                    secrets: {
                        accessToken: 'access-token-1',
                        refreshToken: null,
                        providerSession: null,
                    },
                    now: () => now,
                    replaceTokens: async () => ({ kind: 'updated' }),
                    markReconnectRequired: async () => undefined,
                } as never),
            getPublisherCredential: async () => null,
            resolvePublisherCredentialSecrets: async () => null,
            replacePublisherCredentialTokens: async () => ({ kind: 'not_found' }),
            markPublisherCredentialReconnectRequired: async () => undefined,
        },
        media: {
            openRepresentationContent: async (
                _projectId: string,
                assetId: string,
                _representationId: string,
                range?: { start: number; end: number }
            ) => {
                const pinned = mediaById.get(assetId)
                const bytes = options.bytesByAsset.get(assetId)
                if (!pinned || !bytes) return null
                const slice = range ? bytes.subarray(range.start, range.end) : bytes
                return {
                    representation: { storeId: pinned.storeId, objectKey: pinned.objectKey },
                    size: pinned.byteSize,
                    contentType: pinned.contentType,
                    sha256: pinned.sha256,
                    stream: streamOf(new Uint8Array(slice)),
                } as never
            },
        },
        resolveMediaUrl: options.resolveMediaUrl ?? (async () => null),
        providerMediaDeliveryStore: {} as never,
    } as unknown as BuiltInProviderExecutionInput
}

function makeFetcher(options: { statusSequence?: string[] } = {}) {
    const calls: { url: URL; method: string; body: string; headers: Headers }[] = []
    let statusIndex = 0
    const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        const method = init?.method ?? 'GET'
        const body = typeof init?.body === 'string' ? init.body : ''
        calls.push({ url, method, body, headers: new Headers(init?.headers) })
        if (url.pathname.endsWith('/creator_info/query/')) {
            return Response.json({
                data: {
                    max_video_post_duration_sec: 600,
                    privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'],
                    comment_disabled: false,
                    duet_disabled: false,
                    stitch_disabled: false,
                },
                error: { code: 'ok', message: '' },
            })
        }
        if (url.pathname.endsWith('/video/init/')) {
            return Response.json({
                data: {
                    publish_id: 'publish-video-1',
                    upload_url: 'https://upload.example.test/video-session',
                },
                error: { code: 'ok', message: '' },
            })
        }
        if (url.pathname.endsWith('/content/init/')) {
            return Response.json({
                data: {
                    publish_id: 'publish-photo-1',
                    upload_url: 'https://upload.example.test/photo-session',
                },
                error: { code: 'ok', message: '' },
            })
        }
        if (url.pathname.endsWith('/status/fetch/')) {
            const sequence = options.statusSequence ?? ['PUBLISH_COMPLETE']
            const status = sequence[Math.min(statusIndex++, sequence.length - 1)]
            return Response.json({
                data: { publish_id: 'publish-x', status },
                error: { code: 'ok', message: '' },
            })
        }
        if (url.hostname === 'upload.example.test') return new Response(null, { status: 200 })
        return Response.json({ error: { code: 'not_found', message: 'missing' } }, { status: 404 })
    }
    return { fetcher, calls }
}

function makeAdapter(fetcher: TikTokFetcherLike, checkpoints: FakeCheckpoints) {
    return createTikTokProviderAdapter({
        tiktokPublishCheckpoints: checkpoints,
        tiktokFetcher: fetcher,
    } as unknown as Parameters<typeof createTikTokProviderAdapter>[0])
}

type TikTokFetcherLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

describe('TikTok worker', () => {
    test('uploads video bytes in chunks and publishes on completion', async () => {
        const bytes = new Uint8Array(1024).fill(7)
        const pinned = pinnedMedia(bytes, 'video/mp4', 'video')
        const checkpoints = new FakeCheckpoints()
        const { fetcher, calls } = makeFetcher()
        const adapter = makeAdapter(fetcher, checkpoints)
        const outcome = await adapter.execute(
            makeInput({
                media: [pinned],
                bytesByAsset: new Map([['asset-1', bytes]]),
            })
        )
        expect(outcome.type).toBe('published')
        if (outcome.type === 'published') expect(outcome.externalId).toBe('publish-video-1')
        expect(checkpoints.checkpoint?.kind).toBe('complete')
        const initCall = calls.find(call => call.url.pathname.endsWith('/video/init/'))!
        expect(JSON.parse(initCall.body).source_info.source).toBe('FILE_UPLOAD')
        expect(calls.some(call => call.method === 'PUT')).toBe(true)
        const put = calls.find(call => call.method === 'PUT')!
        expect(put.headers.get('content-type')).toBe('video/mp4')
    })

    test('uploads QuickTime chunks with the MOV content type', async () => {
        const bytes = new Uint8Array(16).fill(3)
        const pinned = pinnedMedia(bytes, 'video/quicktime', 'video')
        const checkpoints = new FakeCheckpoints()
        const { fetcher, calls } = makeFetcher()
        const adapter = makeAdapter(fetcher, checkpoints)
        const outcome = await adapter.execute(
            makeInput({
                media: [pinned],
                bytesByAsset: new Map([['asset-1', bytes]]),
            })
        )
        expect(outcome.type).toBe('published')
        const put = calls.find(call => call.method === 'PUT')!
        expect(put.headers.get('content-type')).toBe('video/quicktime')
    })

    test('pulls the video from a signed URL when one is available', async () => {
        const bytes = new Uint8Array(10).fill(1)
        const pinned = pinnedMedia(bytes, 'video/mp4', 'video')
        const checkpoints = new FakeCheckpoints()
        const { fetcher, calls } = makeFetcher()
        const adapter = makeAdapter(fetcher, checkpoints)
        const outcome = await adapter.execute(
            makeInput({
                media: [pinned],
                bytesByAsset: new Map([['asset-1', bytes]]),
                resolveMediaUrl: async () => 'https://cdn.example.test/video.mp4',
            })
        )
        expect(outcome.type).toBe('published')
        const initCall = calls.find(call => call.url.pathname.endsWith('/video/init/'))!
        expect(JSON.parse(initCall.body).source_info.source).toBe('PULL_FROM_URL')
        expect(calls.some(call => call.method === 'PUT')).toBe(false)
    })

    test('stops waiting when a TikTok upload or processing outlives its window', async () => {
        const bytes = new Uint8Array(10).fill(1)
        const pinned = pinnedMedia(bytes, 'video/mp4', 'video')
        const checkpoints = new FakeCheckpoints()
        checkpoints.checkpoint = {
            kind: 'processing',
            publishId: 'publish-old-1',
            // Created long before the fixed clock of this fixture.
            createdAt: now - 49 * 24 * 60 * 60 * 1_000,
        }
        const { fetcher, calls } = makeFetcher({ statusSequence: ['PROCESSING_UPLOAD'] })
        const adapter = makeAdapter(fetcher, checkpoints)
        const outcome = await adapter.execute(
            makeInput({
                media: [pinned],
                bytesByAsset: new Map([['asset-1', bytes]]),
            })
        )
        expect(outcome.type).toBe('ambiguous')
        expect(calls).toHaveLength(0)
    })

    test('defers while TikTok processes, then publishes from the checkpoint', async () => {
        const bytes = new Uint8Array(10).fill(1)
        const pinned = pinnedMedia(bytes, 'video/mp4', 'video')
        const checkpoints = new FakeCheckpoints()
        const { fetcher } = makeFetcher({
            statusSequence: ['PROCESSING_UPLOAD', 'PUBLISH_COMPLETE'],
        })
        const adapter = makeAdapter(fetcher, checkpoints)
        const input = makeInput({
            media: [pinned],
            bytesByAsset: new Map([['asset-1', bytes]]),
            resolveMediaUrl: async () => 'https://cdn.example.test/video.mp4',
        })
        const first = await adapter.execute(input)
        expect(first.type).toBe('deferred')
        const second = await adapter.execute(input)
        expect(second.type).toBe('published')
        expect(checkpoints.checkpoint?.kind).toBe('complete')
    })

    test('uploads a photo carousel when no public URL is available', async () => {
        const first = new Uint8Array([1, 2, 3])
        const second = new Uint8Array([4, 5])
        const pinnedFirst = { ...pinnedMedia(first, 'image/jpeg', 'image'), id: 'media-1' }
        const pinnedSecond = {
            ...pinnedMedia(second, 'image/jpeg', 'image'),
            id: 'media-2',
            assetId: 'asset-2',
        }
        pinnedSecond.sha256 = createHash('sha256').update(second).digest('hex')
        const checkpoints = new FakeCheckpoints()
        const { fetcher, calls } = makeFetcher()
        const adapter = makeAdapter(fetcher, checkpoints)
        const outcome = await adapter.execute(
            makeInput({
                media: [pinnedFirst, pinnedSecond],
                bytesByAsset: new Map([
                    ['asset-1', first],
                    ['asset-2', second],
                ]),
                content: { title: 'Carousel', privacyLevel: 'SELF_ONLY' },
            })
        )
        expect(outcome.type).toBe('published')
        if (outcome.type === 'published') expect(outcome.externalId).toBe('publish-photo-1')
        const initCall = calls.find(call => call.url.pathname.endsWith('/content/init/'))!
        expect(JSON.parse(initCall.body).post_mode).toBe('MEDIA_UPLOAD')
        expect(calls.some(call => call.method === 'PUT')).toBe(true)
    })
})
