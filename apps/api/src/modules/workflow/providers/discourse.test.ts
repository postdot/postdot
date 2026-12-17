import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    discourseChannelProfile,
    packDiscourseCredentials,
    type DiscourseFetcher,
    type DiscoursePublishOutcome,
    type DiscoursePublisher,
} from '@postdot/discourse'

import { createDiscourseProviderAdapter } from '../../../providers/discourse/worker'
import type { ProviderWorkerContext } from '../../../providers/worker-context'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const API_USERNAME = 'postdot-bot'
const API_KEY = 'discourse-api-key-value'
const PACKED_CREDENTIALS = packDiscourseCredentials(API_USERNAME, API_KEY)
const SITE_URL = 'https://meta.discourse.org'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-discourse',
        projectId: 'project-discourse',
        publicationId: 'publication-discourse',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: discourseChannelProfile,
        content: {
            title: 'Postdot release notes',
            content: '# A calmer publishing workflow',
            media: [],
        },
        publisherId: 'publisher-discourse',
        channelId: 'channel-discourse',
        channelName: 'Discourse forum',
        kind: 'discourse',
        credentialId: 'credential-discourse',
        externalAccountId: API_USERNAME,
        destination: { type: 'channel', id: '42', name: 'Announcements' },
        providerId: 'discourse',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: SITE_URL,
        authentication: null,
        attempt: 1,
        media: [],
        ...overrides,
    }
}

function createCredentials(accessToken: string = PACKED_CREDENTIALS) {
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
        throw new Error('Discourse does not use provider media delivery checkpoints')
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
        projectId: 'project-discourse',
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
        objectKey: 'projects/project-discourse/media/representation-0',
    }
}

function executeWith(
    publisher: DiscoursePublisher,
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
        adapter: createDiscourseProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: DiscoursePublisher['publishPost']): DiscoursePublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: API_USERNAME,
                    username: API_USERNAME,
                    siteUrl: SITE_URL,
                    categoryId: 42,
                    categoryName: 'Announcements',
                },
            }
        },
        publishPost,
    }
}

describe('Discourse provider adapter', () => {
    it('publishes the post with unpacked credentials and the stored category', async () => {
        let publishedInput: Parameters<DiscoursePublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: '900',
                externalUrl: 'https://meta.discourse.org/t/release-notes/900',
            }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: '900',
            externalUrl: 'https://meta.discourse.org/t/release-notes/900',
        })
        expect(publishedInput).toEqual({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'Postdot release notes',
            bodyText: '# A calmer publishing workflow',
            categoryId: 42,
        })
    })

    it('omits the category for an account destination on the shared credential', async () => {
        let publishedInput: Parameters<DiscoursePublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: '901' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                destination: { type: 'account', id: API_USERNAME, name: API_USERNAME },
            })
        )

        await adapter.execute(input)
        expect(publishedInput).toEqual({
            siteUrl: SITE_URL,
            apiUsername: API_USERNAME,
            apiKey: API_KEY,
            title: 'Postdot release notes',
            bodyText: '# A calmer publishing workflow',
        })
    })

    it('fails permanently without publishing when the site URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '900' }
        })
        for (const endpointUrl of [null, 'http://meta.discourse.org', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('publishes two channels sharing one credential to their own categories', async () => {
        const publishedInputs: Array<Parameters<DiscoursePublisher['publishPost']>[0]> = []
        const publisher = stubPublisher(async input => {
            publishedInputs.push(input)
            return { type: 'published', externalId: '900' }
        })

        const first = executeWith(publisher)
        await first.adapter.execute(first.input)
        const second = executeWith(
            publisher,
            createTarget({
                channelId: 'channel-discourse-releases',
                destination: { type: 'channel', id: '7', name: 'Releases' },
            })
        )
        await second.adapter.execute(second.input)

        expect(publishedInputs.map(input => input.categoryId)).toEqual([42, 7])
        expect(publishedInputs.map(input => input.apiKey)).toEqual([API_KEY, API_KEY])
    })

    it('fails permanently when the destination carries neither category nor account', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '900' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ destination: { type: 'organization', id: '42', name: 'Org' } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('routes publish requests through the threaded discourse fetcher past 64 KiB', async () => {
        const { createDiscourseAdapters } = await import('../../../providers/discourse/module')
        const largeCooked = 'x'.repeat(100_000)
        const discourseFetcher: DiscourseFetcher = async () =>
            Response.json({
                id: 1001,
                topic_id: 900,
                topic_slug: 'release-notes',
                cooked: largeCooked,
            })
        const genericFetcher: DiscourseFetcher = async () => {
            throw new Error('Generic 64 KiB fetcher must not be used for Discourse')
        }
        const adapters = createDiscourseAdapters({
            publisher: {} as ProviderWorkerContext['publisher'],
            fetcher: genericFetcher,
            discourseFetcher,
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
            externalId: '900',
            externalUrl: 'https://meta.discourse.org/t/release-notes/900',
        })
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<DiscoursePublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Discourse rejected the API username or API key',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the stored credential cannot be unpacked', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '900' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'not-packed-json')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media Discourse cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '900' }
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
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: '900' }))
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { content: 'Body', media: [] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('discourse')
        expect(adapter.revision).toBe('post-v1')
    })
})
