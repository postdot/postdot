import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    hashnodeChannelProfile,
    type HashnodePublishOutcome,
    type HashnodePublisher,
} from '@postdot/hashnode'

import { createHashnodeProviderAdapter } from '../../../providers/hashnode/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'hn-test-token-value'
const HOST = 'blog.example.test'
const PUBLICATION_ID = 'pub-123'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-hashnode',
        projectId: 'project-hashnode',
        publicationId: 'publication-hashnode',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: hashnodeChannelProfile,
        content: {
            title: 'Postdot release notes',
            content_markdown: '# A calmer publishing workflow',
            media: [],
            subtitle: 'What changed.',
            tags: ['release'],
            original_article_url: 'https://origin.example.com/post',
        },
        publisherId: 'publisher-hashnode',
        channelId: 'channel-hashnode',
        channelName: 'Hashnode blog',
        kind: 'hashnode',
        credentialId: 'credential-hashnode',
        externalAccountId: PUBLICATION_ID,
        destination: { type: 'account', id: PUBLICATION_ID, name: 'Field Notes' },
        providerId: 'hashnode',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: HOST,
        authentication: null,
        attempt: 1,
        media: [],
        ...overrides,
    }
}

function createCredentials() {
    let reconnectCalls = 0
    const port: PublisherCredentialExecutionPort = {
        withPublisherCredentialRefresh: async () => {
            throw new Error('This provider must not renew credentials')
        },
        async resolvePublisherCredentialSecrets() {
            return { accessToken: ACCESS_TOKEN, refreshToken: null, providerSession: null }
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
        throw new Error('Hashnode does not use provider media delivery checkpoints')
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
        projectId: 'project-hashnode',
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
        objectKey: 'projects/project-hashnode/media/representation-0',
    }
}

function executeWith(
    publisher: HashnodePublisher,
    target: PublisherExecutionTarget = createTarget(),
    resolveMediaUrl?: BuiltInProviderExecutionInput['resolveMediaUrl']
) {
    const credentials = createCredentials()
    const input: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        ...(resolveMediaUrl === undefined ? {} : { resolveMediaUrl }),
        providerMediaDeliveryStore: createUncalledDeliveryPort(),
    }
    return {
        adapter: createHashnodeProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: HashnodePublisher['publishPost']): HashnodePublisher {
    return {
        async verifyPublication() {
            return {
                kind: 'success',
                value: {
                    publicationId: PUBLICATION_ID,
                    publicationHost: HOST,
                    title: 'Field Notes',
                    url: 'https://blog.example.com/',
                    username: 'writer',
                    name: 'A Writer',
                },
            }
        },
        publishPost,
    }
}

describe('Hashnode provider adapter', () => {
    it('publishes the post and resolves one cover image through signed media delivery', async () => {
        let publishedInput: Parameters<HashnodePublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: 'post-42' }
        })
        const media = createMedia()
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    title: 'Postdot release notes',
                    content_markdown: '# A calmer publishing workflow',
                    media: [{ assetId: media.assetId }],
                    subtitle: 'What changed.',
                    tags: ['release'],
                    original_article_url: 'https://origin.example.com/post',
                },
                media: [media],
                mediaReferenceCount: 1,
            }),
            async () => 'https://media.example/postdot/signed-image'
        )

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: 'post-42',
        })
        expect(publishedInput).toEqual({
            accessToken: ACCESS_TOKEN,
            publicationId: PUBLICATION_ID,
            title: 'Postdot release notes',
            contentMarkdown: '# A calmer publishing workflow',
            subtitle: 'What changed.',
            tags: ['release'],
            originalArticleUrl: 'https://origin.example.com/post',
            coverImageUrl: 'https://media.example/postdot/signed-image',
        })
    })

    it('fails permanently without publishing when the publication host is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'post-42' }
        })
        for (const endpointUrl of [null, 'no-dot-host', 'not a host']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<HashnodePublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Hashnode rejected the Personal Access Token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the revision has no title', async () => {
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: 'post-42' }))
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { content_markdown: 'Body', media: [] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('hashnode')
        expect(adapter.revision).toBe('post-v1')
    })
})
