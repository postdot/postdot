import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    packWordPressCredentials,
    wordpressChannelProfile,
    type WordPressPublishOutcome,
    type WordPressPublisher,
} from '@postdot/wordpress'

import { createWordPressProviderAdapter } from '../../../providers/wordpress/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const USERNAME = 'editor'
const APPLICATION_PASSWORD = 'correct horse battery staple'
const PACKED_CREDENTIALS = packWordPressCredentials(USERNAME, APPLICATION_PASSWORD)
const SITE_URL = 'https://blog.example.test'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-wordpress',
        projectId: 'project-wordpress',
        publicationId: 'publication-wordpress',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: wordpressChannelProfile,
        content: {
            title: 'Postdot release notes',
            content: '# A calmer publishing workflow',
            media: [],
            status: 'draft',
        },
        publisherId: 'publisher-wordpress',
        channelId: 'channel-wordpress',
        channelName: 'WordPress blog',
        kind: 'wordpress',
        credentialId: 'credential-wordpress',
        externalAccountId: '42',
        destination: { type: 'account', id: '42', name: 'Field Notes' },
        providerId: 'wordpress',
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
        throw new Error('WordPress does not use provider media delivery checkpoints')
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
        projectId: 'project-wordpress',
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
        objectKey: 'projects/project-wordpress/media/representation-0',
    }
}

function executeWith(
    publisher: WordPressPublisher,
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
        adapter: createWordPressProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: WordPressPublisher['publishPost']): WordPressPublisher {
    return {
        async verifySite() {
            return {
                kind: 'success',
                value: {
                    userId: '42',
                    name: 'Paula Editor',
                    slug: 'paula',
                    siteName: 'Field Notes',
                    siteUrl: SITE_URL,
                },
            }
        },
        publishPost,
    }
}

describe('WordPress provider adapter', () => {
    it('publishes the post with unpacked credentials and optional content', async () => {
        let publishedInput: Parameters<WordPressPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: '1234',
                externalUrl: 'https://blog.example.test/hello/',
            }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    title: 'Postdot release notes',
                    content: '# A calmer publishing workflow',
                    media: [],
                    status: 'draft',
                    excerpt: 'What changed.',
                    slug: 'release-notes',
                },
            })
        )

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: '1234',
            externalUrl: 'https://blog.example.test/hello/',
        })
        expect(publishedInput).toEqual({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
            title: 'Postdot release notes',
            bodyText: '# A calmer publishing workflow',
            status: 'draft',
            excerpt: 'What changed.',
            slug: 'release-notes',
        })
    })

    it('fails permanently without publishing when the site URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '1234' }
        })
        for (const endpointUrl of [null, 'http://blog.example.test', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<WordPressPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'WordPress rejected the username or application password',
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
            return { type: 'published', externalId: '1234' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'not-packed-json')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media WordPress cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '1234' }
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
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: '1234' }))
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { content: 'Body', media: [] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('wordpress')
        expect(adapter.revision).toBe('post-v1')
    })
})
