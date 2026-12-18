import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import { slackChannelProfile, type SlackPublishOutcome, type SlackPublisher } from '@postdot/slack'

import { createSlackProviderAdapter } from '../../../providers/slack/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const BOT_TOKEN = 'xoxb-test-token-123'
const CHANNEL_ID = 'C0123456789'
const TEAM_URL = 'https://myteam.slack.com'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-slack',
        projectId: 'project-slack',
        publicationId: 'publication-slack',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: slackChannelProfile,
        content: {
            text: 'A calmer publishing workflow',
            media: [],
            unfurlLinks: false,
        },
        publisherId: 'publisher-slack',
        channelId: 'channel-slack',
        channelName: 'Slack alerts',
        kind: 'slack',
        credentialId: 'credential-slack',
        externalAccountId: 'B0123456789',
        destination: { type: 'channel', id: CHANNEL_ID, name: 'general' },
        providerId: 'slack',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: TEAM_URL,
        authentication: null,
        attempt: 1,
        media: [],
        ...overrides,
    }
}

function createCredentials(accessToken: string = BOT_TOKEN) {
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
        throw new Error('Slack does not use provider media delivery checkpoints')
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
        projectId: 'project-slack',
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
        objectKey: 'projects/project-slack/media/representation-0',
    }
}

function executeWith(
    publisher: SlackPublisher,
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
        adapter: createSlackProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishMessage: SlackPublisher['publishMessage']): SlackPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: 'B0123456789',
                    botId: 'B0123456789',
                    username: 'postdot-bot',
                    teamName: 'My Team',
                    teamId: 'T0123456789',
                    teamUrl: TEAM_URL,
                    channelId: CHANNEL_ID,
                    channelName: 'general',
                },
            }
        },
        publishMessage,
    }
}

describe('Slack provider adapter', () => {
    it('publishes the message with the stored bot token and optional content', async () => {
        let publishedInput: Parameters<SlackPublisher['publishMessage']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: `${CHANNEL_ID}:1717986912.123456`,
                externalUrl: `${TEAM_URL}/archives/${CHANNEL_ID}/p1717986912123456`,
            }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: `${CHANNEL_ID}:1717986912.123456`,
            externalUrl: `${TEAM_URL}/archives/${CHANNEL_ID}/p1717986912123456`,
        })
        expect(publishedInput).toEqual({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'A calmer publishing workflow',
            unfurlLinks: false,
            teamUrl: TEAM_URL,
        })
    })

    it('publishes without a team URL when the connection has no endpoint URL', async () => {
        let publishedInput: Parameters<SlackPublisher['publishMessage']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: `${CHANNEL_ID}:1.2` }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ endpointUrl: null, content: { text: 'Hello', media: [] } })
        )

        await expect(adapter.execute(input)).resolves.toMatchObject({ type: 'published' })
        expect(publishedInput).toEqual({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
    })

    it('fails permanently without publishing when the team URL is unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '1.2' }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ endpointUrl: 'http://myteam.slack.com' })
        )
        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently without publishing when the destination is not a Slack channel', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '1.2' }
        })
        for (const destination of [
            null,
            { type: 'account' as const, id: 'B0123456789', name: 'postdot-bot' },
            { type: 'channel' as const, id: 'general', name: 'general' },
        ]) {
            const { adapter, input } = executeWith(publisher, createTarget({ destination }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<SlackPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Slack rejected the bot token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the stored credential is not a valid bot token', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '1.2' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'xoxp-123-abc')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media Slack cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '1.2' }
        })
        const media = createMedia()
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    text: 'A calmer publishing workflow',
                    media: [{ assetId: media.assetId }],
                },
                media: [media],
                mediaReferenceCount: 1,
            })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision has no message text', async () => {
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: '1.2' }))
        const { adapter, input } = executeWith(publisher, createTarget({ content: { media: [] } }))

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('slack')
        expect(adapter.revision).toBe('message-v1')
    })
})
