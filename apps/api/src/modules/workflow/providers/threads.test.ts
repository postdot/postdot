import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type {
    PublisherCredentialRefreshContext,
    PublisherExecutionMedia,
    PublisherExecutionTarget,
    ReplacePublisherCredentialTokensInput,
} from '@postdot/db'
import {
    threadsChannelProfile,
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
                    providerSession: options.providerSession ?? session,
                },
                async replaceTokens(input) {
                    replacements.push(input as ReplacePublisherCredentialTokensInput)
                    return { kind: 'updated', credential: {} } as never
                },
                async markReconnectRequired() {
                    reconnectCalls += 1
                },
            }
            return operation(context)
        },
        async resolvePublisherCredentialSecrets() {
            return {
                accessToken: options.accessToken ?? TOKEN,
                refreshToken: null,
                providerSession: options.providerSession ?? session,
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

function createUncalledDeliveryPort(): ProviderMediaDeliveryPort {
    const uncalled = (): never => {
        throw new Error('Threads does not use provider media delivery checkpoints')
    }
    return {
        reserve: uncalled,
        start: uncalled,
        recordRemoteMediaId: uncalled,
        complete: uncalled,
        fail: uncalled,
        retry: uncalled,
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

function mediaStoreFor(bytes: Uint8Array) {
    return {
        async openRepresentationContent() {
            return {
                representation: {
                    storeId: 'local',
                    objectKey: 'projects/project-threads/media/representation-0',
                },
                size: bytes.byteLength,
                contentType: 'image/jpeg',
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

function stubPublisher(publishPost: ThreadsPublisher['publishPost']): ThreadsPublisher {
    return {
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
        publishPost,
        async createContainer() {
            return { kind: 'success', value: { containerId: '18000000000000001' } }
        },
        async readContainerStatus() {
            return {
                kind: 'success',
                value: { containerId: '18000000000000001', status: 'finished' },
            }
        },
        async publishContainer(): Promise<ThreadsPublishOutcome> {
            return { type: 'published', externalId: '18100000000000001' }
        },
    }
}

function executeWith(input: {
    readonly publisher: ThreadsPublisher
    readonly target?: PublisherExecutionTarget
    readonly credentials?: ReturnType<typeof createCredentials>
    readonly fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    readonly withMedia?: boolean
}) {
    const credentials = input.credentials ?? createCredentials()
    const target = input.target ?? createTarget()
    const executionInput: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        providerMediaDeliveryStore: createUncalledDeliveryPort(),
        ...(input.withMedia
            ? {
                  media: mediaStoreFor(new Uint8Array([1, 2, 3, 4])),
                  resolveMediaUrl: async () => MEDIA_URL,
              }
            : {}),
    }
    return {
        credentials,
        run: () =>
            createThreadsProviderAdapter({
                createPublisher: () => input.publisher,
                fetcher: input.fetcher,
            }).execute(executionInput),
    }
}

describe('Threads provider adapter', () => {
    it('publishes text with the stored token and account destination', async () => {
        let publishedInput: Parameters<ThreadsPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: '18100000000000002' }
        })
        const { run } = executeWith({ publisher })
        const outcome = await run()
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000002' })
        expect(publishedInput).toEqual({
            userId: USER_ID,
            accessToken: TOKEN,
            text: 'Hello Threads',
        })
    })

    it('publishes pinned media through its signed public URL with alt text', async () => {
        let publishedInput: Parameters<ThreadsPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: '18100000000000003' }
        })
        const target = createTarget({
            content: { text: 'A photo', media: [{ assetId: 'asset-0' }] },
            media: [createMedia()],
            mediaReferenceCount: 1,
        })
        const { run } = executeWith({ publisher, target, withMedia: true })
        const outcome = await run()
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000003' })
        expect(publishedInput?.media).toEqual([
            { kind: 'image', url: MEDIA_URL, altText: 'A sunset over the bay' },
        ])
    })

    it('marks the credential for reconnection when Threads rejects the token', async () => {
        const publisher = stubPublisher(async () => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'unauthorized',
            errorMessage: 'Threads rejected the access token',
        }))
        const { run, credentials } = executeWith({ publisher })
        const outcome = await run()
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'unauthorized' })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the destination is not the connected account', async () => {
        let called = false
        const publisher = stubPublisher(async () => {
            called = true
            return { type: 'published', externalId: '18100000000000004' }
        })
        const target = createTarget({
            destination: { type: 'account', id: '999', name: 'someone-else' },
        })
        const { run } = executeWith({ publisher, target })
        const outcome = await run()
        expect(outcome.type).toBe('permanent_failure')
        expect(called).toBe(false)
    })

    it('refreshes an old long-lived token before publishing', async () => {
        let publishedInput: Parameters<ThreadsPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: '18100000000000005' }
        })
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
        expect(outcome).toEqual({ type: 'published', externalId: '18100000000000005' })
        expect(publishedInput?.accessToken).toBe('refreshed-token')
        expect(credentials.replacements).toHaveLength(1)
        expect(credentials.replacements[0]?.accessToken).toBe('refreshed-token')
        expect(credentials.replacements[0]?.expiresAt).toBe(now + 5_184_000_000)
    })

    it('never publishes with a credential past its known deadline', async () => {
        let called = false
        const publisher = stubPublisher(async () => {
            called = true
            return { type: 'published', externalId: '18100000000000006' }
        })
        const credentials = createCredentials({ expiresAt: now - 1_000 })
        const { run } = executeWith({ publisher, credentials })
        const outcome = await run()
        expect(outcome.type).toBe('permanent_failure')
        expect(called).toBe(false)
        expect(credentials.reconnectCalls).toBe(1)
    })
})
