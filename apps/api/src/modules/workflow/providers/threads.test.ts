import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type {
    ProviderMediaDelivery,
    PublisherCredentialRefreshContext,
    PublisherExecutionMedia,
    PublisherExecutionTarget,
    ReplacePublisherCredentialTokensInput,
} from '@postdot/db'
import {
    threadsChannelProfile,
    type ThreadsContainerStatus,
    type ThreadsPublishOutcome,
    type ThreadsPublisher,
} from '@postdot/threads'

import { createThreadsProviderAdapter } from '../../../providers/threads/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const USER_ID = '17841400008460056'
const TOKEN = 'threads-access-token-value'
const MEDIA_URL = 'https://media.example.com/photo.jpg?signature=abc'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-threads',
        projectId: 'project-threads',
        publicationId: 'publication-threads',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: threadsChannelProfile,
        content: { text: 'Hello Threads', media: [] },
        publisherId: 'publisher-threads',
        channelId: 'channel-threads',
        channelName: 'Threads updates',
        kind: 'threads',
        credentialId: 'credential-threads',
        externalAccountId: USER_ID,
        destination: { type: 'account', id: USER_ID, name: 'postdot' },
        providerId: 'threads',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: null,
        authentication: null,
        attempt: 1,
        media: [],
        ...overrides,
    }
}

interface CredentialFixtureOptions {
    readonly accessToken?: string
    readonly expiresAt?: number | null
    readonly providerSession?: string | null
}

function createCredentials(options: CredentialFixtureOptions = {}) {
    let reconnectCalls = 0
    const replacements: ReplacePublisherCredentialTokensInput[] = []
    const session =
        options.providerSession ??
        JSON.stringify({
            version: 1,
            issuedAt: now,
            userId: USER_ID,
        })
    const port: PublisherCredentialExecutionPort = {
        async withPublisherCredentialRefresh(_projectId, _credentialId, operation) {
            const context: PublisherCredentialRefreshContext = {
                credential: { expiresAt: options.expiresAt ?? null } as never,
                now: () => now,
                secrets: {
                    accessToken: options.accessToken ?? TOKEN,
                    refreshToken: null,
                    providerSession: session,
                },
                async replaceTokens(input) {
                    replacements.push(input as ReplacePublisherCredentialTokensInput)
                    return { kind: 'updated', credential: {} } as never
                },
                async markReconnectRequired() {
                    reconnectCalls += 1
                    return null
                },
            }
            return operation(context)
        },
        async resolvePublisherCredentialSecrets() {
            return {
                accessToken: options.accessToken ?? TOKEN,
                refreshToken: null,
                providerSession: session,
            }
        },
        async replacePublisherCredentialTokens() {
            return { kind: 'conflict' } as never
        },
        async markPublisherCredentialReconnectRequired() {
            reconnectCalls += 1
        },
    }
    return {
        port,
        replacements,
        get reconnectCalls() {
            return reconnectCalls
        },
    }
}

function createDeliveryPort(seed: readonly ProviderMediaDelivery[] = []) {
    const records = new Map<string, ProviderMediaDelivery>()
    for (const delivery of seed) records.set(delivery.id, delivery)
    const byKey = (projectId: string, executionMediaId: string) =>
        [...records.values()].find(
            d => d.projectId === projectId && d.executionMediaId === executionMediaId
        )
    const port: ProviderMediaDeliveryPort = {
        async reserve(input) {
            const existing = byKey(input.projectId, input.executionMediaId)
            if (existing) return existing
            const delivery: ProviderMediaDelivery = {
                id: `delivery-${input.executionMediaId}`,
                projectId: input.projectId,
                executionMediaId: input.executionMediaId,
                publisherId: input.publisherId,
                providerId: input.providerId,
                state: 'pending',
                attempts: 0,
                remoteMediaId: null,
                remoteMediaUrl: null,
                remoteMediaExpiresAt: null,
                lastAttemptAt: null,
                completedAt: null,
                errorCode: null,
                errorMessage: null,
                createdAt: input.at ?? now,
                updatedAt: input.at ?? now,
            }
            records.set(delivery.id, delivery)
            return delivery
        },
        async start(input) {
            const current = records.get(input.deliveryId)
            if (!current) return null
            const next = {
                ...current,
                state: 'uploading' as const,
                attempts: current.attempts + 1,
                lastAttemptAt: input.at ?? now,
                updatedAt: input.at ?? now,
            }
            records.set(next.id, next)
            return next
        },
        async recordRemoteMediaId(input) {
            const current = records.get(input.deliveryId)
            if (!current) return null
            const next = {
                ...current,
                remoteMediaId: input.remoteMediaId,
                lastAttemptAt: input.at ?? now,
                updatedAt: input.at ?? now,
            }
            records.set(next.id, next)
            return next
        },
        async complete(input) {
            const current = records.get(input.deliveryId)
            if (!current) return null
            const next = {
                ...current,
                state: 'uploaded' as const,
                remoteMediaId: input.remoteMediaId,
                completedAt: input.at ?? now,
                updatedAt: input.at ?? now,
            }
            records.set(next.id, next)
            return next
        },
        async fail(input) {
            const current = records.get(input.deliveryId)
            if (!current) return null
            const next = {
                ...current,
                state: input.ambiguous ? ('ambiguous' as const) : ('failed' as const),
                errorCode: input.errorCode,
                errorMessage: input.errorMessage,
                updatedAt: input.at ?? now,
            }
            records.set(next.id, next)
            return next
        },
        async retry(input) {
            const current = records.get(input.deliveryId)
            if (!current) return null
            const next = {
                ...current,
                state: 'pending' as const,
                errorCode: null,
                errorMessage: null,
                updatedAt: input.at ?? now,
            }
            records.set(next.id, next)
            return next
        },
    }
    return { port, records }
}

function seededDelivery(overrides: Partial<ProviderMediaDelivery> = {}): ProviderMediaDelivery {
    return {
        id: 'delivery-execution-media-0',
        projectId: 'project-threads',
        executionMediaId: 'execution-media-0',
        publisherId: 'publisher-threads',
        providerId: 'threads',
        state: 'uploaded',
        attempts: 1,
        remoteMediaId: '18000000000000001',
        remoteMediaUrl: null,
        remoteMediaExpiresAt: null,
        lastAttemptAt: now - 60_000,
        completedAt: now - 60_000,
        errorCode: null,
        errorMessage: null,
        createdAt: now - 60_000,
        updatedAt: now - 60_000,
        ...overrides,
    }
}

function createMedia(overrides: Partial<PublisherExecutionMedia> = {}): PublisherExecutionMedia {
    const bytes = new Uint8Array([1, 2, 3, 4])
    return {
        id: 'execution-media-0',
        projectId: 'project-threads',
        executionRevisionId: 'execution-revision-1',
        targetRevisionMediaId: 'target-media-0',
        assetId: 'asset-0',
        representationId: 'representation-0',
        position: 0,
        contentPath: '/media/0',
        role: null,
        accessibilityText: 'A sunset over the bay',
        threadPosition: null,
        originalFilename: 'sunset.jpg',
        contentType: 'image/jpeg',
        family: 'image',
        byteSize: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        width: 1200,
        height: 800,
        durationMs: null,
        storeId: 'local',
        objectKey: 'projects/project-threads/media/representation-0',
        ...overrides,
    }
}

function mediaStoreFor(bytes: Uint8Array, contentType = 'image/jpeg') {
    return {
        async openRepresentationContent() {
            return {
                representation: {
                    storeId: 'local',
                    objectKey: 'projects/project-threads/media/representation-0',
                },
                size: bytes.byteLength,
                contentType,
                sha256: createHash('sha256').update(bytes).digest('hex'),
                lastModified: now,
                stream: new ReadableStream<Uint8Array>({
                    start(controller) {
                        controller.enqueue(bytes)
                        controller.close()
                    },
                }),
            }
        },
    } as unknown as NonNullable<BuiltInProviderExecutionInput['media']>
}

interface PublisherHandlers {
    readonly createContainer?: ThreadsPublisher['createContainer']
    readonly readContainerStatus?: ThreadsPublisher['readContainerStatus']
    readonly publishContainer?: ThreadsPublisher['publishContainer']
}

function stubPublisher(handlers: PublisherHandlers = {}) {
    const calls = {
        create: [] as Array<Parameters<ThreadsPublisher['createContainer']>[0]>,
        read: [] as Array<Parameters<ThreadsPublisher['readContainerStatus']>[0]>,
        publish: [] as Array<Parameters<ThreadsPublisher['publishContainer']>[0]>,
    }
    const publisher: ThreadsPublisher = {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: USER_ID,
                    username: 'postdot',
                    name: 'Postdot',
                    profilePictureUrl: null,
                },
            }
        },
        async publishPost() {
            throw new Error('The worker publishes containers explicitly, never via publishPost')
        },
        async createContainer(input) {
            calls.create.push(input)
            if (handlers.createContainer) return handlers.createContainer(input)
            return { kind: 'success', value: { containerId: '18000000000000001' } }
        },
        async readContainerStatus(input) {
            calls.read.push(input)
            if (handlers.readContainerStatus) return handlers.readContainerStatus(input)
            return {
                kind: 'success',
                value: {
                    containerId: input.containerId,
                    status: 'finished' as ThreadsContainerStatus,
                },
            }
        },
        async publishContainer(input) {
            calls.publish.push(input)
            if (handlers.publishContainer) return handlers.publishContainer(input)
            return { type: 'published', externalId: '18100000000000001' } as ThreadsPublishOutcome
        },
    }
    return { publisher, calls }
}

function executeWith(input: {
    readonly publisher: ThreadsPublisher
    readonly target?: PublisherExecutionTarget
    readonly credentials?: ReturnType<typeof createCredentials>
    readonly fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    readonly withMedia?: boolean
    readonly mediaContentType?: string
    readonly deliveries?: ReturnType<typeof createDeliveryPort>
}) {
    const credentials = input.credentials ?? createCredentials()
    const target = input.target ?? createTarget()
    const deliveries = input.deliveries ?? createDeliveryPort()
    const executionInput: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        providerMediaDeliveryStore: deliveries.port,
        providerMediaGroupDeliveryStore: deliveries.port,
        ...(input.withMedia
            ? {
                  media: mediaStoreFor(new Uint8Array([1, 2, 3, 4]), input.mediaContentType),
                  resolveMediaUrl: async () => MEDIA_URL,
              }
            : {}),
    }
    return {
        credentials,
        deliveries,
        run: () =>
            createThreadsProviderAdapter({
                createPublisher: () => input.publisher,
                fetcher: input.fetcher,
            }).execute(executionInput),
    }
}

function imageTarget(): PublisherExecutionTarget {
    return createTarget({
        content: { text: 'A photo', media: [{ assetId: 'asset-0' }] },
        media: [createMedia()],
        mediaReferenceCount: 1,
    })
}

describe('Threads provider adapter', () => {
    it('publishes text through a TEXT container', async () => {
        const { publisher, calls } = stubPublisher()
        const { run } = executeWith({ publisher })
        const outcome = await run()
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000001' })
        expect(calls.create[0]).toMatchObject({
            userId: USER_ID,
            accessToken: TOKEN,
            mediaType: 'TEXT',
            text: 'Hello Threads',
        })
        expect(calls.publish[0]).toEqual({
            userId: USER_ID,
            accessToken: TOKEN,
            containerId: '18000000000000001',
        })
    })

    it('creates an image container from the signed media URL, polls it, then publishes', async () => {
        const { publisher, calls } = stubPublisher()
        const { run } = executeWith({ publisher, target: imageTarget(), withMedia: true })
        const outcome = await run()
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000001' })
        expect(calls.create[0]).toMatchObject({
            mediaType: 'IMAGE',
            imageUrl: MEDIA_URL,
            altText: 'A sunset over the bay',
            text: 'A photo',
        })
        expect(calls.read).toHaveLength(1)
        expect(calls.publish).toHaveLength(1)
    })

    it('defers while a video container prepares, then resumes the same checkpointed container', async () => {
        let status: ThreadsContainerStatus = 'in_progress'
        const { publisher, calls } = stubPublisher({
            readContainerStatus: async input => ({
                kind: 'success',
                value: { containerId: input.containerId, status },
            }),
        })
        const target = createTarget({
            content: { text: 'A clip', media: [{ assetId: 'asset-0' }] },
            media: [
                createMedia({
                    family: 'video',
                    contentType: 'video/mp4',
                    threadPosition: null,
                    originalFilename: 'clip.mp4',
                    accessibilityText: null,
                    width: null,
                    height: null,
                    durationMs: 12_000,
                }),
            ],
            mediaReferenceCount: 1,
        })
        const { run } = executeWith({
            publisher,
            target,
            withMedia: true,
            mediaContentType: 'video/mp4',
        })

        const first = await run()
        expect(first).toMatchObject({ type: 'deferred', resumeAfterMs: 30_000 })
        expect(calls.create).toHaveLength(1)
        expect(calls.create[0]?.mediaType).toBe('VIDEO')
        expect(calls.publish).toHaveLength(0)

        status = 'finished'
        const second = await run()
        expect(second).toEqual({ type: 'published', externalId: '18100000000000001' })
        // The retry resumed the checkpointed container instead of creating one.
        expect(calls.create).toHaveLength(1)
        expect(calls.publish).toHaveLength(1)
    })

    it('resumes a seeded container identity without re-creating the container', async () => {
        const { publisher, calls } = stubPublisher()
        const deliveries = createDeliveryPort([seededDelivery()])
        const { run } = executeWith({
            publisher,
            target: imageTarget(),
            withMedia: true,
            deliveries,
        })
        const outcome = await run()
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000001' })
        expect(calls.create).toHaveLength(0)
        expect(calls.read[0]?.containerId).toBe('18000000000000001')
        expect(calls.publish[0]?.containerId).toBe('18000000000000001')
    })

    it('marks the credential for reconnection when Threads rejects the token', async () => {
        const { publisher } = stubPublisher({
            publishContainer: async () => ({
                type: 'permanent_failure',
                effectOccurred: false,
                code: 'unauthorized',
                errorMessage: 'Threads rejected the access token',
            }),
        })
        const { run, credentials } = executeWith({ publisher })
        const outcome = await run()
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'unauthorized' })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the destination is not the connected account', async () => {
        const { publisher, calls } = stubPublisher()
        const target = createTarget({
            destination: { type: 'account', id: '999', name: 'someone-else' },
        })
        const { run } = executeWith({ publisher, target })
        const outcome = await run()
        expect(outcome.type).toBe('permanent_failure')
        expect(calls.create).toHaveLength(0)
    })

    it('refreshes an old long-lived token before publishing', async () => {
        const { publisher, calls } = stubPublisher()
        const fetcher = async () =>
            Response.json({
                access_token: 'refreshed-token',
                token_type: 'bearer',
                expires_in: 5_184_000,
            })
        const credentials = createCredentials({
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: now - 48 * 60 * 60 * 1000,
                userId: USER_ID,
            }),
        })
        const { run } = executeWith({ publisher, fetcher, credentials })
        const outcome = await run()
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000001' })
        expect(calls.create[0]?.accessToken).toBe('refreshed-token')
        expect(credentials.replacements).toHaveLength(1)
        expect(credentials.replacements[0]?.accessToken).toBe('refreshed-token')
        expect(credentials.replacements[0]?.expiresAt).toBe(now + 5_184_000_000)
    })

    it('never publishes with a credential past its known deadline', async () => {
        const { publisher, calls } = stubPublisher()
        const credentials = createCredentials({ expiresAt: now - 1_000 })
        const { run } = executeWith({ publisher, credentials })
        const outcome = await run()
        expect(outcome.type).toBe('permanent_failure')
        expect(calls.create).toHaveLength(0)
        expect(credentials.reconnectCalls).toBe(1)
    })
})
