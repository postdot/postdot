import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import { ghostChannelProfile, type GhostPublishOutcome, type GhostPublisher } from '@postdot/ghost'

import { createGhostProviderAdapter } from '../../../providers/ghost/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const API_KEY = `${'0'.repeat(24)}:${'a'.repeat(64)}`
const SITE_URL = 'https://blog.example.test'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-ghost',
        projectId: 'project-ghost',
        publicationId: 'publication-ghost',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: ghostChannelProfile,
        content: {
            title: 'Postdot release notes',
            html: '# A calmer publishing workflow',
            media: [],
            tags: ['release'],
            status: 'draft',
        },
        publisherId: 'publisher-ghost',
        channelId: 'channel-ghost',
        channelName: 'Ghost blog',
        kind: 'ghost',
        credentialId: 'credential-ghost',
        externalAccountId: SITE_URL,
        destination: { type: 'account', id: SITE_URL, name: 'Field Notes' },
        providerId: 'ghost',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: SITE_URL,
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
            return { accessToken: API_KEY, refreshToken: null, providerSession: null }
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
        throw new Error('Ghost does not use provider media delivery checkpoints')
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
        projectId: 'project-ghost',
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
        objectKey: 'projects/project-ghost/media/representation-0',
    }
}

function executeWith(
    publisher: GhostPublisher,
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
        adapter: createGhostProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: GhostPublisher['publishPost']): GhostPublisher {
    return {
        async verifySite() {
            return {
                kind: 'success',
                value: { title: 'Field Notes', url: `${SITE_URL}/` },
            }
        },
        publishPost,
    }
}

describe('Ghost provider adapter', () => {
    it('publishes the post and resolves one feature image through signed media delivery', async () => {
        let publishedInput: Parameters<GhostPublisher['publishPost']>[0] | undefined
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
                    html: '# A calmer publishing workflow',
                    media: [{ assetId: media.assetId }],
                    tags: ['release'],
                    status: 'draft',
                    custom_excerpt: 'What changed.',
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
            siteUrl: SITE_URL,
            adminApiKey: API_KEY,
            title: 'Postdot release notes',
            bodyText: '# A calmer publishing workflow',
            status: 'draft',
            tags: ['release'],
            customExcerpt: 'What changed.',
            featureImageUrl: 'https://media.example/postdot/signed-image',
        })
    })

    it('fails permanently without publishing when the site URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'post-42' }
        })
        for (const endpointUrl of [null, 'http://blog.example.test', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<GhostPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Ghost rejected the Admin API key',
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
            createTarget({ content: { html: 'Body', media: [] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('ghost')
        expect(adapter.revision).toBe('post-v1')
    })
})
