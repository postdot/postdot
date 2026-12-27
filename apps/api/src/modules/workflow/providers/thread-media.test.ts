import { expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { MASTODON_EXECUTION_CONTRACT_REVISION } from '@postdot/mastodon'

import { createMastodonProviderAdapter } from '../../../providers/mastodon/worker'
import { createXProviderAdapter, xContinuationContent } from '../../../providers/x/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaContentStore,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'
import { withThreadExecution } from './thread'

const now = 1_800_000_000_000
const credentials: PublisherCredentialExecutionPort = {
    async withPublisherCredentialRefresh(_projectId, credentialId, operation) {
        const secrets = {
            accessToken: 'publisher-access-token',
            refreshToken: null,
            providerSession: null,
        }
        return operation({
            credential: {
                id: credentialId,
                projectId: 'project-thread-media',
                providerId: 'fixture',
                externalAccountId: 'account-thread-media',
                externalAccountName: null,
                state: 'active',
                scopes: [],
                connectedByActorId: 'actor-thread-media',
                createdAt: now,
                updatedAt: now,
                expiresAt: null,
                providerApplicationId: null,
            },
            secrets,
            now: () => now,
            replaceTokens: async () => ({ kind: 'conflict' }),
            markReconnectRequired: async () => null,
        })
    },
    async resolvePublisherCredentialSecrets() {
        return {
            accessToken: 'publisher-access-token',
            refreshToken: null,
            providerSession: null,
        }
    },
    async replacePublisherCredentialTokens() {
        return { kind: 'conflict' }
    },
    async markPublisherCredentialReconnectRequired() {},
}

/**
 * A checkpoint store that keeps what it was told, so a test can see which message each upload
 * was reserved for. Every upload is new, which is what a first attempt does.
 */
function mediaDeliveryStore(): ProviderMediaDeliveryPort {
    const deliveries = new Map<
        string,
        { id: string; state: string; remoteMediaId: string | null }
    >()
    const row = (input: {
        executionMediaId: string
        state: 'pending' | 'uploading' | 'uploaded'
        remoteMediaId?: string
    }) => {
        const existing = deliveries.get(input.executionMediaId)
        const delivery = {
            id: `delivery-${input.executionMediaId}`,
            state: input.state,
            remoteMediaId: input.remoteMediaId ?? existing?.remoteMediaId ?? null,
        }
        deliveries.set(input.executionMediaId, delivery)
        return {
            id: delivery.id,
            projectId: 'project-thread-media',
            executionMediaId: input.executionMediaId,
            publisherId: 'publisher-thread-media',
            providerId: 'fixture',
            state: delivery.state,
            attempts: 1,
            remoteMediaId: delivery.remoteMediaId,
            remoteMediaUrl: null,
            remoteMediaExpiresAt: null,
            lastAttemptAt: now,
            completedAt: input.state === 'uploaded' ? now : null,
            errorCode: null,
            errorMessage: null,
            createdAt: now,
            updatedAt: now,
        }
    }
    return {
        async reserve(input) {
            return row({ executionMediaId: input.executionMediaId, state: 'pending' })
        },
        async start(input) {
            return row({ executionMediaId: deliveryId(input.deliveryId), state: 'uploading' })
        },
        async recordRemoteMediaId(input) {
            return row({
                executionMediaId: deliveryId(input.deliveryId),
                state: 'uploading',
                remoteMediaId: input.remoteMediaId,
            })
        },
        async complete(input) {
            return row({
                executionMediaId: deliveryId(input.deliveryId),
                state: 'uploaded',
                remoteMediaId: input.remoteMediaId,
            })
        },
        async fail(input) {
            return row({ executionMediaId: deliveryId(input.deliveryId), state: 'pending' })
        },
        async retry() {
            return null
        },
    }
}

function deliveryId(executionMediaId: string): string {
    return executionMediaId.replace(/^delivery-/, '')
}

const bytes = new Uint8Array([1, 2, 3, 4])
const media = (assetId: string, threadPosition: number | null) => ({
    id: assetId,
    projectId: 'project-thread-media',
    executionRevisionId: 'execution-revision-thread-media',
    targetRevisionMediaId: `target-media-${assetId}`,
    assetId,
    representationId: `representation-${assetId}`,
    position: threadPosition === null ? 0 : threadPosition + 1,
    contentPath: threadPosition === null ? '/media/0' : `/thread/${threadPosition}/media/0`,
    role: null,
    accessibilityText: `${assetId} description`,
    threadPosition,
    originalFilename: `${assetId}.png`,
    contentType: 'image/png',
    family: 'image' as const,
    byteSize: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    width: 1,
    height: 1,
    durationMs: null,
    storeId: 'local',
    objectKey: `projects/project-thread-media/media/${assetId}`,
})

const checksum = createHash('sha256').update(bytes).digest('hex')

/** What the media lifecycle service hands a publisher: the bytes behind one representation. */
const mediaContent: ProviderMediaContentStore = {
    async openRepresentationContent(_projectId, assetId, representationId) {
        const pinned = [media('root', null), media('reply', 0)].find(
            item => item.assetId === assetId
        )!
        return {
            representation: {
                id: representationId,
                projectId: pinned.projectId,
                assetId: pinned.assetId,
                kind: 'original',
                sourceRepresentationId: null,
                state: 'ready',
                storeId: pinned.storeId,
                objectKey: pinned.objectKey,
                declaredContentType: null,
                detectedContentType: pinned.contentType,
                detectedFormat: 'png',
                family: pinned.family,
                byteSize: pinned.byteSize,
                sha256: pinned.sha256,
                width: 1,
                height: 1,
                durationMs: null,
                pageCount: null,
                isAnimated: false,
                processorId: null,
                processorVersion: null,
                recipeJson: null,
                failureCode: null,
                failureMessage: null,
                createdAt: now,
                updatedAt: now,
            },
            stream: new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(bytes)
                    controller.close()
                },
            }),
            size: pinned.byteSize,
            contentType: pinned.contentType,
            sha256: checksum,
            lastModified: new Date(now),
        }
    },
}

/** The thread checkpoints, in memory: a first attempt reserves and settles every message. */
const threadStore: NonNullable<BuiltInProviderExecutionInput['threadStore']> = {
    async hasPriorEffects() {
        return false
    },
    async listPublication() {
        return []
    },
    async reserve(identity) {
        return {
            projectId: identity.projectId,
            executionRevisionId: identity.executionRevisionId,
            position: identity.position,
            state: 'pending',
            externalId: null,
            externalUrl: null,
            externalCid: null,
            errorMessage: null,
        }
    },
    async start() {
        return true
    },
    async settle() {
        return true
    },
}

const threadContent = {
    text: 'First',
    media: [{ assetId: 'root' }],
    thread: [{ text: 'Second', media: [{ assetId: 'reply' }] }, { text: 'Third' }],
}

function xTarget(): BuiltInProviderExecutionInput['target'] {
    return {
        jobId: 'job-thread-media',
        projectId: 'project-thread-media',
        publicationId: 'publication-thread-media',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-thread-media',
        profileVersionId: 'profile-thread-media',
        mediaReferenceCount: 2,
        profile: {
            id: 'x',
            version: 2,
            profileHash: 'sha256:x-thread',
            schemaHash: 'sha256:x-thread-schema',
            origin: 'built_in',
            contentSchema: { type: 'object' },
            fieldBindings: [{ id: 'text', semantic: 'primary_text', path: '/text' }],
            capabilities: { revision: 'x-thread', textFields: [], mediaFields: [], relations: [] },
            execution: { kind: 'built_in', contractId: 'x', revision: 'post-v2' },
        },
        content: threadContent,
        publisherId: 'publisher-thread-media',
        channelId: 'channel-thread-media',
        channelName: 'X',
        kind: 'x',
        credentialId: 'credential-thread-media',
        externalAccountId: 'x-account-thread-media',
        destination: { type: 'account', id: 'x-account-thread-media', name: 'Conformance' },
        providerId: 'x',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: null,
        authentication: null,
        attempt: 1,
        media: [media('root', null), media('reply', 0)],
    }
}

it('uploads each reply’s own media on X, attaches it to that reply and keeps the AI label', async () => {
    const published: object[] = []
    const uploads: string[] = []
    const adapter = withThreadExecution(
        createXProviderAdapter({
            publisher: {
                async getMe() {
                    return {
                        kind: 'success',
                        value: { id: 'x-account-thread-media', name: 'X', username: 'x' },
                    }
                },
                async uploadMedia(_token, input) {
                    uploads.push(input.contentType)
                    return {
                        type: 'uploaded',
                        remoteMediaId: `remote-${uploads.length}`,
                        ready: true,
                        expiresAfterSecs: null,
                    }
                },
                async publishTweet(input) {
                    published.push({
                        text: input.text,
                        replyToId: input.replyToId,
                        mediaIds: input.mediaIds,
                        madeWithAi: input.madeWithAi,
                    })
                    return { type: 'published', externalId: `${published.length}00` }
                },
            },
        }),
        'post-v2',
        () => true,
        { continuationContent: xContinuationContent }
    )

    const outcome = await adapter.execute({
        target: { ...xTarget(), content: { ...threadContent, madeWithAi: true } },
        now,
        threadStore,
        credentials,
        media: mediaContent,
        providerMediaDeliveryStore: mediaDeliveryStore(),
    })

    expect(outcome).toMatchObject({ type: 'published' })
    // One upload for the first message, one for the reply; the third message has none.
    expect(uploads).toEqual(['image/png', 'image/png'])
    expect(published).toEqual([
        { text: 'First', replyToId: undefined, mediaIds: ['remote-1'], madeWithAi: true },
        { text: 'Second', replyToId: '100', mediaIds: ['remote-2'], madeWithAi: true },
        // The X package leaves the label out of a message without media.
        { text: 'Third', replyToId: '200', mediaIds: [], madeWithAi: true },
    ])
})

// The instance the connection was made against, as a real Mastodon credential records.
const mastodonSecrets = {
    accessToken: 'publisher-access-token',
    refreshToken: null,
    providerSession: JSON.stringify({
        version: 1,
        instanceUrl: 'https://mastodon.example',
        clientId: 'mastodon-client',
        clientSecret: 'mastodon-secret',
    }),
}

it('uploads a reply’s media on Mastodon and attaches it to that status', async () => {
    const published: { text: string; parentId?: string; mediaIds: readonly string[] }[] = []
    const adapter = withThreadExecution(
        createMastodonProviderAdapter({
            createPublisher: () => ({
                async verifyConnection() {
                    return {
                        kind: 'success',
                        value: {
                            accountId: 'mastodon-account-thread-media',
                            username: 'conformance',
                            displayName: 'Conformance',
                        },
                    }
                },
                async uploadMedia() {
                    return {
                        type: 'uploaded',
                        remoteMediaId: `remote-${published.length + 1}`,
                        ready: true,
                    }
                },
                async publishStatus(input) {
                    published.push({
                        text: input.text,
                        parentId: input.threadReply?.parentId,
                        mediaIds: input.mediaIds ?? [],
                    })
                    return { type: 'published', externalId: `${published.length}00` }
                },
                // A status thread never carries a poll or a video, so these answer plainly.
                async getPollLimits() {
                    return {
                        kind: 'success',
                        value: {
                            maxOptions: 4,
                            maxCharactersPerOption: 25,
                            minExpiration: 300,
                            maxExpiration: 86_400,
                        },
                    }
                },
                async getVideoLimits() {
                    return {
                        kind: 'success',
                        value: {
                            supportedMimeTypes: [],
                            maxBytes: 1_000_000,
                            maxPixels: 1_000_000,
                        },
                    }
                },
                async registerApplication() {
                    return {
                        kind: 'success',
                        value: { clientId: 'client', clientSecret: 'secret' },
                    }
                },
                async verifyCredentials() {
                    return {
                        kind: 'success',
                        value: {
                            id: 'mastodon-account-thread-media',
                            acct: 'conformance',
                            username: 'conformance',
                            displayName: 'Conformance',
                        },
                    }
                },
                async getMedia(_token, mediaId) {
                    return {
                        kind: 'success',
                        value: {
                            id: mediaId,
                            type: 'image',
                            url: `https://mastodon.example/${mediaId}`,
                        },
                    }
                },
            }),
        }),
        MASTODON_EXECUTION_CONTRACT_REVISION,
        () => true
    )

    const outcome = await adapter.execute({
        target: {
            ...xTarget(),
            kind: 'mastodon',
            publisherId: 'publisher-thread-media',
            providerId: 'mastodon',
            endpointUrl: 'https://mastodon.example',
            destination: {
                type: 'account',
                id: 'mastodon-account-thread-media',
                name: 'Conformance',
            },
            externalAccountId: 'mastodon-account-thread-media',
            profile: {
                ...xTarget().profile,
                id: 'mastodon',
                capabilities: {
                    revision: 'mastodon-thread',
                    textFields: [],
                    mediaFields: [],
                    relations: [],
                },
                execution: {
                    kind: 'built_in',
                    contractId: 'mastodon',
                    revision: MASTODON_EXECUTION_CONTRACT_REVISION,
                },
            },
            content: { ...threadContent, visibility: 'public' },
        },
        now,
        threadStore,
        credentials: {
            ...credentials,
            async resolvePublisherCredentialSecrets() {
                return mastodonSecrets
            },
            async withPublisherCredentialRefresh(_projectId, credentialId, operation) {
                return operation({
                    credential: {
                        id: credentialId,
                        projectId: 'project-thread-media',
                        providerId: 'mastodon',
                        externalAccountId: 'mastodon-account-thread-media',
                        externalAccountName: null,
                        state: 'active',
                        scopes: [],
                        connectedByActorId: 'actor-thread-media',
                        createdAt: now,
                        updatedAt: now,
                        expiresAt: null,
                        providerApplicationId: null,
                    },
                    secrets: mastodonSecrets,
                    now: () => now,
                    replaceTokens: async () => ({ kind: 'conflict' }),
                    markReconnectRequired: async () => null,
                })
            },
        },
        media: mediaContent,
        providerMediaDeliveryStore: mediaDeliveryStore(),
    })

    expect(outcome).toMatchObject({ type: 'published' })
    expect(published.map(item => [item.text, item.parentId, item.mediaIds.length])).toEqual([
        ['First', undefined, 1],
        ['Second', '100', 1],
        ['Third', '200', 0],
    ])
})
