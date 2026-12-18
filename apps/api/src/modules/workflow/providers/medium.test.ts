import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import { mediumChannelProfile, type MediumPublisher } from '@postdot/medium'

import { createMediumProviderAdapter } from '../../../providers/medium/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'medium-worker-access-token'
const USER_ID = 'user123'
const PUBLICATION_ID = 'pub456'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-medium',
        projectId: 'project-medium',
        publicationId: 'publication-medium',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: mediumChannelProfile,
        content: {
            title: 'A calmer publishing workflow',
            content_markdown: 'Body text',
            media: [],
        },
        publisherId: 'publisher-medium',
        channelId: 'channel-medium',
        channelName: 'Medium announcements',
        kind: 'medium',
        credentialId: 'credential-medium',
        externalAccountId: USER_ID,
        destination: { type: 'account', id: USER_ID, name: 'annwriter' },
        providerId: 'medium',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: null,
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
        throw new Error('Medium does not use provider media delivery checkpoints')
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
        projectId: 'project-medium',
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
        objectKey: 'projects/project-medium/media/representation-0',
    }
}

function executeWith(
    publisher: MediumPublisher,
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
        adapter: createMediumProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: MediumPublisher['publishPost']): MediumPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: USER_ID,
                    username: 'annwriter',
                    name: 'Ann Writer',
                    url: 'https://medium.com/@annwriter',
                    publicationId: null,
                    publicationName: null,
                    publicationUrl: null,
                },
            }
        },
        publishPost,
    }
}

describe('Medium provider adapter', () => {
    it('publishes a Markdown post with the stored token and the account destination', async () => {
        let publishedInput: Parameters<MediumPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: 'post789',
                externalUrl: 'https://medium.com/@annwriter/a-title-post789',
            }
        })
        const { adapter, input } = executeWith(publisher)

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('published')
        expect(publishedInput).toEqual({
            accessToken: ACCESS_TOKEN,
            authorId: USER_ID,
            title: 'A calmer publishing workflow',
            content: 'Body text',
        })
    })

    it('publishes to a publication destination with tags, canonical URL, status, and notify options', async () => {
        let publishedInput: Parameters<MediumPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: 'post790' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                destination: { type: 'organization', id: PUBLICATION_ID, name: 'Postdot Journal' },
                content: {
                    title: 'A story worth reading',
                    content_markdown: '# Story',
                    tags: ['tech'],
                    canonical_url: 'https://example.com/story',
                    publish_status: 'draft',
                    notify_followers: false,
                    media: [],
                },
            })
        )

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('published')
        expect(publishedInput).toMatchObject({
            authorId: USER_ID,
            publicationId: PUBLICATION_ID,
            title: 'A story worth reading',
            content: '# Story',
            tags: ['tech'],
            canonicalUrl: 'https://example.com/story',
            publishStatus: 'draft',
            notifyFollowers: false,
        })
    })

    it('fails before dispatch when the account destination does not match the credential account', async () => {
        const publisher = stubPublisher(async () => {
            throw new Error('must not be called')
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ destination: { type: 'account', id: 'user-other', name: 'other' } })
        )

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('permanent_failure')
    })

    it('fails before dispatch when the post carries media', async () => {
        const publisher = stubPublisher(async () => {
            throw new Error('must not be called')
        })
        const media = createMedia()
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ media: [media], mediaReferenceCount: 1 })
        )

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type === 'permanent_failure') {
            expect(outcome.errorMessage).toContain('media')
        }
    })

    it('fails before dispatch when the title or body is missing', async () => {
        const publisher = stubPublisher(async () => {
            throw new Error('must not be called')
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { title: 'A title', content_markdown: ' ', media: [] } })
        )

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('permanent_failure')
    })

    it('marks the credential reconnect-required when Medium rejects the access token', async () => {
        const publisher = stubPublisher(async () => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Medium rejected the access token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('permanent_failure')
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('treats a throwing publisher as an ambiguous outcome', async () => {
        const publisher = stubPublisher(async () => {
            throw new Error('boom')
        })
        const { adapter, input } = executeWith(publisher)

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('ambiguous')
    })
})
