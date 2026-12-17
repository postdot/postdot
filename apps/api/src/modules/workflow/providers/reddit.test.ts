import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import { redditChannelProfile, type RedditPublisher } from '@postdot/reddit'

import { createRedditProviderAdapter } from '../../../providers/reddit/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'reddit-worker-access-token'
const SUBREDDIT = 'postdot'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-reddit',
        projectId: 'project-reddit',
        publicationId: 'publication-reddit',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: redditChannelProfile,
        content: {
            title: 'A calmer publishing workflow',
            text: 'Body text',
            media: [],
        },
        publisherId: 'publisher-reddit',
        channelId: 'channel-reddit',
        channelName: 'Reddit announcements',
        kind: 'reddit',
        credentialId: 'credential-reddit',
        externalAccountId: 't2_abc123',
        destination: { type: 'channel', id: SUBREDDIT, name: `r/${SUBREDDIT}` },
        providerId: 'reddit',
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
        throw new Error('Reddit does not use provider media delivery checkpoints')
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
        projectId: 'project-reddit',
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
        objectKey: 'projects/project-reddit/media/representation-0',
    }
}

function executeWith(
    publisher: RedditPublisher,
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
        adapter: createRedditProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPost: RedditPublisher['publishPost']): RedditPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: 't2_abc123',
                    username: 'postdot_bot',
                    subreddit: SUBREDDIT,
                    subredditName: `r/${SUBREDDIT}`,
                    subredditType: 'public',
                },
            }
        },
        publishPost,
    }
}

describe('Reddit provider adapter', () => {
    it('publishes a self post with the stored access token and the destination subreddit', async () => {
        let publishedInput: Parameters<RedditPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: 't3_abc123',
                externalUrl: `https://www.reddit.com/r/${SUBREDDIT}/comments/abc123/title/`,
            }
        })
        const { adapter, input } = executeWith(publisher)

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('published')
        expect(publishedInput).toEqual({
            accessToken: ACCESS_TOKEN,
            subreddit: SUBREDDIT,
            title: 'A calmer publishing workflow',
            text: 'Body text',
        })
    })

    it('publishes a link post with url, flair, and flag options from the content', async () => {
        let publishedInput: Parameters<RedditPublisher['publishPost']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: 't3_link1' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    title: 'A link worth reading',
                    url: 'https://example.com/story',
                    flairId: 't5_flair1',
                    nsfw: true,
                    spoiler: false,
                    media: [],
                },
            })
        )

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('published')
        expect(publishedInput).toMatchObject({
            title: 'A link worth reading',
            url: 'https://example.com/story',
            flairId: 't5_flair1',
            nsfw: true,
            spoiler: false,
        })
    })

    it('fails before dispatch when the destination is not a subreddit channel', async () => {
        const publisher = stubPublisher(async () => {
            throw new Error('must not be called')
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ destination: { type: 'account', id: 't2_abc123', name: 'bot' } })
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
            createTarget({ content: { title: 'A title', media: [] } })
        )

        const outcome = await adapter.execute(input)

        expect(outcome.type).toBe('permanent_failure')
    })

    it('marks the credential reconnect-required when Reddit rejects the access token', async () => {
        const publisher = stubPublisher(async () => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Reddit rejected the access token',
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
