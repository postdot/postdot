import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    lemmyChannelProfile,
    type LemmyFetcher,
    type LemmyPublishOutcome,
    type LemmyPublisher,
} from '@postdot/lemmy'

import { createLemmyProviderAdapter } from '../../../providers/lemmy/worker'
import type { ProviderWorkerContext } from '../../../providers/worker-context'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'lemmy-jwt-token-value'
const SITE_URL = 'https://lemmy.world'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-lemmy',
        projectId: 'project-lemmy',
        publicationId: 'publication-lemmy',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: lemmyChannelProfile,
        content: {
            title: 'Postdot release notes',
            content: '# A calmer publishing workflow',
            media: [],
        },
        publisherId: 'publisher-lemmy',
        channelId: 'channel-lemmy',
        channelName: 'Lemmy community',
        kind: 'lemmy',
        credentialId: 'credential-lemmy',
        externalAccountId: '7',
        destination: { type: 'channel', id: '42', name: 'technology' },
        providerId: 'lemmy',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: SITE_URL,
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
        throw new Error('Lemmy does not use provider media delivery checkpoints')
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
        projectId: 'project-lemmy',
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
        objectKey: 'projects/project-lemmy/media/representation-0',
    }
}

function executeWith(
    publisher: LemmyPublisher,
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
        adapter: createLemmyProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: LemmyPublisher['publishPost']): LemmyPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: '7',
                    username: 'postdot_bot',
                    siteUrl: SITE_URL,
                    communityId: 42,
                    communityName: 'technology',
                },
            }
        },
        publishPost,
    }
}

describe('Lemmy provider adapter', () => {
    it('publishes the post with the stored token and destination community', async () => {
        let publishedInput: Parameters<LemmyPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: '99',
                externalUrl: 'https://lemmy.world/post/99',
            }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: '99',
            externalUrl: 'https://lemmy.world/post/99',
        })
        expect(publishedInput).toEqual({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            communityId: 42,
            title: 'Postdot release notes',
            bodyText: '# A calmer publishing workflow',
        })
    })

    it('publishes two channels sharing one credential to their own communities', async () => {
        const publishedInputs: Array<Parameters<LemmyPublisher['publishPost']>[0]> = []
        const publisher = stubPublisher(async input => {
            publishedInputs.push(input)
            return { type: 'published', externalId: '99' }
        })

        const first = executeWith(publisher)
        await first.adapter.execute(first.input)
        const second = executeWith(
            publisher,
            createTarget({
                channelId: 'channel-lemmy-announcements',
                destination: { type: 'channel', id: '43', name: 'announcements' },
            })
        )
        await second.adapter.execute(second.input)

        expect(publishedInputs.map(input => input.communityId)).toEqual([42, 43])
        expect(publishedInputs.map(input => input.accessToken)).toEqual([
            ACCESS_TOKEN,
            ACCESS_TOKEN,
        ])
    })

    it('fails permanently without publishing when the installation URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '99' }
        })
        for (const endpointUrl of [null, 'http://lemmy.world', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('fails permanently when the destination carries no community', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '99' }
        })
        for (const destination of [
            { type: 'account' as const, id: '7', name: 'postdot_bot' },
            { type: 'organization' as const, id: '42', name: 'Org' },
            { type: 'channel' as const, id: 'not-a-number', name: 'Broken' },
            null,
        ]) {
            const { adapter, input } = executeWith(publisher, createTarget({ destination }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('fails permanently when the stored credential is not a usable token', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '99' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'has space')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('routes publish requests through the threaded lemmy fetcher past 64 KiB', async () => {
        const { createLemmyAdapters } = await import('../../../providers/lemmy/module')
        const lemmyFetcher: LemmyFetcher = async () =>
            Response.json({
                post_view: {
                    post: { id: 99, name: 'Postdot release notes' },
                },
            })
        const genericFetcher: LemmyFetcher = async () => {
            throw new Error('Generic 64 KiB fetcher must not be used for Lemmy')
        }
        const adapters = createLemmyAdapters({
            publisher: {} as ProviderWorkerContext['publisher'],
            fetcher: genericFetcher,
            lemmyFetcher,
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
            externalId: '99',
            externalUrl: 'https://lemmy.world/post/99',
        })
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<LemmyPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Lemmy rejected the access token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the revision carries media Lemmy cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '99' }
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

    it('fails permanently when the revision has no title', async () => {
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: '99' }))
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { content: 'Body', media: [] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('lemmy')
        expect(adapter.revision).toBe('post-v1')
    })
})
