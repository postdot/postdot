import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    pixelfedChannelProfile,
    type PixelfedMediaUploadInput,
    type PixelfedPublisher,
    type PublishPixelfedStatusInput,
} from '@postdot/pixelfed'

import { createPixelfedProviderAdapter } from '../../../providers/pixelfed/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'pixelfed-access-token'
const INSTANCE_URL = 'https://photos.example.test'
const ACCOUNT_ID = 'account-7'
const MEDIA_ID = 'execution-media-0'
const MEDIA_URL = 'https://photos.example.test/storage/media-1.jpg'

const bytes = new TextEncoder().encode('photo-bytes')
const sha256 = createHash('sha256').update(bytes).digest('hex')

function createMedia(overrides: Partial<PublisherExecutionMedia> = {}): PublisherExecutionMedia {
    return {
        id: MEDIA_ID,
        projectId: 'project-pixelfed',
        executionRevisionId: 'execution-revision-1',
        targetRevisionMediaId: 'target-media-0',
        assetId: 'asset-0',
        representationId: 'representation-0',
        position: 0,
        contentPath: '/media/0',
        role: null,
        accessibilityText: 'A calm lake at dawn',
        threadPosition: null,
        originalFilename: 'lake.jpg',
        contentType: 'image/jpeg',
        family: 'image',
        byteSize: bytes.byteLength,
        sha256,
        width: 1,
        height: 1,
        durationMs: null,
        storeId: 'local',
        objectKey: 'projects/project-pixelfed/media/representation-0',
        ...overrides,
    }
}

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    const media = overrides.media ?? []
    return {
        jobId: 'job-pixelfed',
        projectId: 'project-pixelfed',
        publicationId: 'publication-pixelfed',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: media.length,
        profile: pixelfedChannelProfile,
        content: {
            text: 'A calm lake at dawn',
            media: media.map(item => ({ assetId: item.assetId })),
        },
        publisherId: 'publisher-pixelfed',
        channelId: 'channel-pixelfed',
        channelName: 'Pixelfed photos',
        kind: 'pixelfed',
        credentialId: 'credential-pixelfed',
        externalAccountId: ACCOUNT_ID,
        destination: { type: 'account', id: ACCOUNT_ID, name: 'Postdot Photos' },
        providerId: 'pixelfed',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: INSTANCE_URL,
        authentication: null,
        attempt: 1,
        media,
        ...overrides,
    }
}

function createCredentials(accessToken: string = ACCESS_TOKEN) {
    let reconnectCalls = 0
    const port: PublisherCredentialExecutionPort = {
        withPublisherCredentialRefresh: async () => {
            throw new Error('This provider must not renew credentials')
        },
        async resolvePublisherCredentialSecrets() {
            return { accessToken, refreshToken: null, providerSession: null }
        },
        async replacePublisherCredentialTokens() {
            return { kind: 'conflict' }
        },
        async markPublisherCredentialReconnectRequired() {
            reconnectCalls += 1
        },
    }
    return {
        port,
        get reconnectCalls() {
            return reconnectCalls
        },
    }
}

interface DeliveryState {
    state: 'reserved' | 'uploading' | 'uploaded' | 'failed' | 'ambiguous'
    remoteMediaId: string | null
    remoteMediaUrl: string | null
    errorCode: string | null
    ambiguous: boolean
}

function createDeliveryPort(options: { initial?: Partial<DeliveryState> } = {}) {
    const current: DeliveryState = {
        state: 'reserved',
        remoteMediaId: null,
        remoteMediaUrl: null,
        errorCode: null,
        ambiguous: false,
        ...options.initial,
    }
    const transitions: string[] = []
    const delivery = () => ({
        id: 'delivery-1',
        projectId: 'project-pixelfed',
        executionMediaId: MEDIA_ID,
        publisherId: 'publisher-pixelfed',
        providerId: 'pixelfed',
        state: current.state,
        attempts: 1,
        remoteMediaId: current.remoteMediaId,
        remoteMediaUrl: current.remoteMediaUrl,
        remoteMediaExpiresAt: null,
        lastAttemptAt: now,
        completedAt: current.state === 'uploaded' ? now : null,
        errorCode: current.errorCode,
        errorMessage: current.errorCode,
        createdAt: now,
        updatedAt: now,
    })
    const port: ProviderMediaDeliveryPort = {
        async reserve() {
            transitions.push('reserve')
            return delivery() as never
        },
        async start() {
            transitions.push('start')
            current.state = 'uploading'
            return delivery() as never
        },
        async recordRemoteMediaId(input) {
            transitions.push('record')
            current.remoteMediaId = input.remoteMediaId
            return delivery() as never
        },
        async complete(input) {
            transitions.push('complete')
            current.state = 'uploaded'
            current.remoteMediaId = input.remoteMediaId
            current.remoteMediaUrl = input.remoteMediaUrl ?? null
            return delivery() as never
        },
        async fail(input) {
            transitions.push(`fail:${input.errorCode}`)
            current.state = input.ambiguous ? 'ambiguous' : 'failed'
            current.errorCode = input.errorCode
            current.ambiguous = input.ambiguous === true
            return delivery() as never
        },
        async retry() {
            transitions.push('retry')
            current.state = 'reserved'
            return delivery() as never
        },
    }
    return { port, current, transitions }
}

function createMediaPort(media: PublisherExecutionMedia | null) {
    return {
        async openRepresentationContent() {
            if (media === null) return null
            return {
                representation: { storeId: media.storeId, objectKey: media.objectKey },
                size: media.byteSize,
                contentType: media.contentType,
                sha256: media.sha256,
                stream: new Blob([bytes]).stream(),
            } as never
        },
    }
}

function executeWith(options: {
    readonly publisher: PixelfedPublisher
    readonly target?: PublisherExecutionTarget
    readonly accessToken?: string
    readonly delivery?: ReturnType<typeof createDeliveryPort>
    readonly mediaPort?: boolean
    readonly verifiedMedia?: boolean
}) {
    const target = options.target ?? createTarget()
    const credentials = createCredentials(options.accessToken)
    const delivery = options.delivery ?? createDeliveryPort()
    const input: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        media:
            options.mediaPort === false
                ? undefined
                : createMediaPort(
                      options.verifiedMedia === false ? null : (target.media[0] ?? null)
                  ),
        providerMediaDeliveryStore: delivery.port,
    }
    return {
        adapter: createPixelfedProviderAdapter({ createPublisher: () => options.publisher }),
        credentials,
        delivery,
        input,
    }
}

function stubPublisher(overrides: Partial<PixelfedPublisher> = {}): PixelfedPublisher {
    return {
        async verifyAccount() {
            return {
                kind: 'success',
                value: {
                    accountId: ACCOUNT_ID,
                    handle: 'postdot',
                    displayName: 'Postdot Photos',
                    instanceUrl: INSTANCE_URL,
                },
            }
        },
        async uploadMedia() {
            return {
                type: 'uploaded',
                remoteMediaId: 'media-1',
                remoteMediaUrl: MEDIA_URL,
            }
        },
        async publishStatus() {
            return {
                type: 'published',
                externalId: 'status-9',
                externalUrl: `${INSTANCE_URL}/p/postdot/status-9`,
            }
        },
        ...overrides,
    }
}

describe('Pixelfed provider adapter', () => {
    it('uploads the pinned photo and creates the post from the media identifier', async () => {
        const media = createMedia()
        const uploads: PixelfedMediaUploadInput[] = []
        const posts: PublishPixelfedStatusInput[] = []
        const publisher = stubPublisher({
            async uploadMedia(input) {
                uploads.push(input)
                return {
                    type: 'uploaded',
                    remoteMediaId: 'media-1',
                    remoteMediaUrl: MEDIA_URL,
                }
            },
            async publishStatus(input) {
                posts.push(input)
                return {
                    type: 'published',
                    externalId: 'status-9',
                    externalUrl: `${INSTANCE_URL}/p/postdot/status-9`,
                }
            },
        })
        const { adapter, delivery, input } = executeWith({
            publisher,
            target: createTarget({
                media: [media],
                content: {
                    text: 'A calm lake at dawn',
                    media: [{ assetId: media.assetId }],
                    visibility: 'unlisted',
                    sensitive: true,
                    spoilerText: 'Scenery',
                },
            }),
        })

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: 'status-9',
            externalUrl: `${INSTANCE_URL}/p/postdot/status-9`,
        })

        expect(uploads).toHaveLength(1)
        expect(uploads[0]).toMatchObject({
            instanceUrl: INSTANCE_URL,
            accessToken: ACCESS_TOKEN,
            contentType: 'image/jpeg',
            size: bytes.byteLength,
            filename: 'lake.jpg',
            accessibilityText: 'A calm lake at dawn',
        })
        expect(posts).toEqual([
            {
                instanceUrl: INSTANCE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'A calm lake at dawn',
                mediaIds: ['media-1'],
                visibility: 'unlisted',
                sensitive: true,
                spoilerText: 'Scenery',
            },
        ])
        expect(delivery.transitions).toEqual(['reserve', 'start', 'record', 'complete'])
        expect(delivery.current).toMatchObject({
            state: 'uploaded',
            remoteMediaId: 'media-1',
            remoteMediaUrl: MEDIA_URL,
        })
    })

    it('reuses an uploaded delivery instead of uploading the photo again', async () => {
        const media = createMedia()
        let uploads = 0
        const delivery = createDeliveryPort({
            initial: {
                state: 'uploaded',
                remoteMediaId: 'media-existing',
                remoteMediaUrl: MEDIA_URL,
            },
        })
        const { adapter, input } = executeWith({
            publisher: stubPublisher({
                async uploadMedia() {
                    uploads += 1
                    return { type: 'uploaded', remoteMediaId: 'media-1', remoteMediaUrl: MEDIA_URL }
                },
                async publishStatus() {
                    return { type: 'published', externalId: 'status-1' }
                },
            }),
            target: createTarget({ media: [media] }),
            delivery,
        })

        await expect(adapter.execute(input)).resolves.toMatchObject({ type: 'published' })
        expect(uploads).toBe(0)
        expect(delivery.transitions).toEqual(['reserve'])
    })

    it('retries a failed delivery before uploading again', async () => {
        const media = createMedia()
        const delivery = createDeliveryPort({ initial: { state: 'failed' } })
        const { adapter, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({ media: [media] }),
            delivery,
        })

        await expect(adapter.execute(input)).resolves.toMatchObject({ type: 'published' })
        expect(delivery.transitions).toEqual(['reserve', 'retry', 'start', 'record', 'complete'])
    })

    it('treats an unfinished upload as ambiguous so an operator reconciles it', async () => {
        const media = createMedia()
        const delivery = createDeliveryPort({
            initial: { state: 'uploading', remoteMediaId: 'media-pending' },
        })
        const { adapter, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({ media: [media] }),
            delivery,
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'ambiguous' })
        expect(delivery.transitions).toEqual(['reserve'])
    })

    it('requires the media lifecycle service for a photo post', async () => {
        const media = createMedia()
        const { adapter, delivery, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({ media: [media] }),
            mediaPort: false,
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(delivery.transitions).toEqual([])
    })

    it('fails the delivery when the pinned media cannot be verified', async () => {
        const media = createMedia()
        const { adapter, delivery, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({ media: [media] }),
            verifiedMedia: false,
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(delivery.transitions).toEqual(['reserve', 'start', 'fail:media_unavailable'])
        expect(delivery.current).toMatchObject({ state: 'failed', ambiguous: false })
    })

    it('fails the delivery as ambiguous when the upload outcome is unknown', async () => {
        const media = createMedia()
        const { adapter, delivery, input } = executeWith({
            publisher: stubPublisher({
                async uploadMedia() {
                    return {
                        type: 'ambiguous',
                        code: 'network_failure',
                        errorMessage: 'The Pixelfed media upload outcome is unknown',
                    }
                },
            }),
            target: createTarget({ media: [media] }),
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'ambiguous' })
        expect(delivery.transitions).toEqual(['reserve', 'start', 'fail:network_failure'])
        expect(delivery.current).toMatchObject({ state: 'ambiguous', ambiguous: true })
    })

    it('marks the credential for reconnect when Pixelfed rejects the token', async () => {
        const media = createMedia()
        const delivery = createDeliveryPort({
            initial: {
                state: 'uploaded',
                remoteMediaId: 'media-existing',
                remoteMediaUrl: MEDIA_URL,
            },
        })
        const { adapter, credentials, input } = executeWith({
            publisher: stubPublisher({
                async publishStatus() {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        code: 'unauthorized',
                        errorMessage: 'Pixelfed rejected the access token',
                    }
                },
            }),
            target: createTarget({ media: [media] }),
            delivery,
        })

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'unauthorized',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('marks the credential for reconnect when the upload token is rejected', async () => {
        const media = createMedia()
        const { adapter, credentials, input } = executeWith({
            publisher: stubPublisher({
                async uploadMedia() {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        code: 'unauthorized',
                        errorMessage: 'Pixelfed rejected the access token',
                    }
                },
            }),
            target: createTarget({ media: [media] }),
        })

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'unauthorized',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently without work when the installation URL is missing or unsafe', async () => {
        let calls = 0
        const publisher = stubPublisher({
            async publishStatus() {
                calls += 1
                return { type: 'published', externalId: 'status-1' }
            },
        })
        for (const endpointUrl of [null, 'http://photos.example.test', 'not a url']) {
            const media = createMedia()
            const { adapter, input } = executeWith({
                publisher,
                target: createTarget({ endpointUrl, media: [media] }),
            })
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('fails permanently when the destination is not the connected account', async () => {
        const media = createMedia()
        const { adapter, delivery, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({
                media: [media],
                destination: { type: 'channel', id: ACCOUNT_ID, name: 'Other' },
            }),
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(delivery.transitions).toEqual([])
    })

    it('requires a caption and at least one photo', async () => {
        const { adapter, delivery, input } = executeWith({ publisher: stubPublisher() })
        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })

        const media = createMedia()
        const noCaption = executeWith({
            publisher: stubPublisher(),
            target: createTarget({
                media: [media],
                content: { text: '   ', media: [{ assetId: media.assetId }] },
            }),
        })
        expect(await noCaption.adapter.execute(noCaption.input)).toMatchObject({
            type: 'permanent_failure',
        })
        expect(delivery.transitions).toEqual([])
        expect(noCaption.delivery.transitions).toEqual([])
    })

    it('rejects a media type the Pixelfed profile cannot upload', async () => {
        const media = createMedia({ contentType: 'image/gif' })
        const { adapter, delivery, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({ media: [media] }),
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(delivery.transitions).toEqual([])
    })

    it('fails permanently when the stored credential is not a valid access token', async () => {
        const media = createMedia()
        const { adapter, delivery, input } = executeWith({
            publisher: stubPublisher(),
            target: createTarget({ media: [media] }),
            accessToken: 'has space',
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(delivery.transitions).toEqual([])
    })

    it('reports an unknown post outcome as ambiguous', async () => {
        const media = createMedia()
        const delivery = createDeliveryPort({
            initial: {
                state: 'uploaded',
                remoteMediaId: 'media-existing',
                remoteMediaUrl: MEDIA_URL,
            },
        })
        const { adapter, input } = executeWith({
            publisher: stubPublisher({
                async publishStatus() {
                    throw new Error('connection reset')
                },
            }),
            target: createTarget({ media: [media] }),
            delivery,
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'ambiguous' })
    })
})
