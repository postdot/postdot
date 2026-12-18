import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    micropubChannelProfile,
    type MicropubFetcher,
    type MicropubPublishOutcome,
    type MicropubPublisher,
} from '@postdot/micropub'

import { createMicropubProviderAdapter } from '../../../providers/micropub/worker'
import type { ProviderWorkerContext } from '../../../providers/worker-context'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'micropub-access-token-value'
const ENDPOINT_URL = 'https://micro.blog/micropub'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-micropub',
        projectId: 'project-micropub',
        publicationId: 'publication-micropub',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: micropubChannelProfile,
        content: {
            title: 'Postdot release notes',
            content: '# A calmer publishing workflow',
            media: [],
        },
        publisherId: 'publisher-micropub',
        channelId: 'channel-micropub',
        channelName: 'IndieWeb blog',
        kind: 'micropub',
        credentialId: 'credential-micropub',
        externalAccountId: 'channel-micropub:https://micro.blog/micropub',
        destination: {
            type: 'account',
            id: 'channel-micropub:https://micro.blog/micropub',
            name: 'micro.blog',
        },
        providerId: 'micropub',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: ENDPOINT_URL,
        authentication: null,
        attempt: 1,
        media: [],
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

function createUncalledDeliveryPort(): ProviderMediaDeliveryPort {
    const uncalled = (): never => {
        throw new Error('Micropub does not use provider media delivery checkpoints')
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

function createMedia(): PublisherExecutionMedia {
    const bytes = new Uint8Array([1, 2, 3, 4])
    return {
        id: 'execution-media-0',
        projectId: 'project-micropub',
        executionRevisionId: 'execution-revision-1',
        targetRevisionMediaId: 'target-media-0',
        assetId: 'asset-0',
        representationId: 'representation-0',
        position: 0,
        contentPath: '/media/0',
        role: null,
        accessibilityText: 'A Postdot release notes image',
        threadPosition: null,
        originalFilename: 'release-notes.png',
        contentType: 'image/png',
        family: 'image',
        byteSize: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        width: 1,
        height: 1,
        durationMs: null,
        storeId: 'local',
        objectKey: 'projects/project-micropub/media/representation-0',
    }
}

function executeWith(
    publisher: MicropubPublisher,
    target: PublisherExecutionTarget = createTarget(),
    accessToken?: string
) {
    const credentials = createCredentials(accessToken)
    const input: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        providerMediaDeliveryStore: createUncalledDeliveryPort(),
    }
    return {
        adapter: createMicropubProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: MicropubPublisher['publishPost']): MicropubPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: { accountId: ENDPOINT_URL, endpointUrl: ENDPOINT_URL },
            }
        },
        publishPost,
    }
}

describe('Micropub provider adapter', () => {
    it('publishes the post with the stored token and optional title', async () => {
        let publishedInput: Parameters<MicropubPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: 'https://micro.blog/posts/1',
                externalUrl: 'https://micro.blog/posts/1',
            }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: 'https://micro.blog/posts/1',
            externalUrl: 'https://micro.blog/posts/1',
        })
        expect(publishedInput).toEqual({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            title: 'Postdot release notes',
            bodyText: '# A calmer publishing workflow',
        })
    })

    it('publishes without a title when the revision has none', async () => {
        let publishedInput: Parameters<MicropubPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: 'https://micro.blog/posts/2' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { content: 'Body only', media: [] } })
        )

        await adapter.execute(input)
        expect(publishedInput).toEqual({
            endpointUrl: ENDPOINT_URL,
            accessToken: ACCESS_TOKEN,
            bodyText: 'Body only',
        })
        expect(adapter.contractId).toBe('micropub')
        expect(adapter.revision).toBe('post-v1')
    })

    it('fails permanently without publishing when the endpoint URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'https://micro.blog/posts/1' }
        })
        for (const endpointUrl of [null, 'http://micro.blog/micropub', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('fails permanently when the destination does not match the account', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'https://micro.blog/posts/1' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ destination: { type: 'organization', id: '42', name: 'Org' } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('routes publish requests through the threaded micropub fetcher', async () => {
        const { createMicropubAdapters } = await import('../../../providers/micropub/module')
        const micropubFetcher: MicropubFetcher = async () =>
            new Response(null, {
                status: 201,
                headers: { location: 'https://micro.blog/posts/3' },
            })
        const genericFetcher: MicropubFetcher = async () => {
            throw new Error('Generic 64 KiB fetcher must not be used for Micropub')
        }
        const adapters = createMicropubAdapters({
            publisher: {} as ProviderWorkerContext['publisher'],
            fetcher: genericFetcher,
            micropubFetcher,
        })
        const adapter = adapters[0]!
        const credentials = createCredentials()
        const outcome = await adapter.execute({
            target: createTarget(),
            now,
            credentials: credentials.port,
            providerMediaDeliveryStore: createUncalledDeliveryPort(),
        })

        expect(outcome).toMatchObject({
            type: 'published',
            externalId: 'https://micro.blog/posts/3',
        })
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<MicropubPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Micropub rejected the access token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the stored credential is unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'https://micro.blog/posts/1' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'has space')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media Micropub cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'https://micro.blog/posts/1' }
        })
        const media = createMedia()
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    title: 'Postdot release notes',
                    content: '# A calmer publishing workflow',
                    media: [{ assetId: media.assetId }],
                },
                media: [media],
                mediaReferenceCount: 1,
            })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision has no content', async () => {
        const publisher = stubPublisher(async () => ({
            type: 'published' as const,
            externalId: 'https://micro.blog/posts/1',
        }))
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { title: 'Title', media: [] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
    })
})
