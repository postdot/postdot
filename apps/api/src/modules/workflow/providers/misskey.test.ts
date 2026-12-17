import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    misskeyChannelProfile,
    type MisskeyPublishOutcome,
    type MisskeyPublisher,
} from '@postdot/misskey'

import { createMisskeyProviderAdapter } from '../../../providers/misskey/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'test-access-token-123'
const SITE_URL = 'https://social.example.test'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-misskey',
        projectId: 'project-misskey',
        publicationId: 'publication-misskey',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: misskeyChannelProfile,
        content: {
            text: 'A calmer publishing workflow',
            media: [],
            visibility: 'followers',
        },
        publisherId: 'publisher-misskey',
        channelId: 'channel-misskey',
        channelName: 'Misskey notes',
        kind: 'misskey',
        credentialId: 'credential-misskey',
        externalAccountId: 'a1b2c3',
        destination: { type: 'account', id: 'a1b2c3', name: 'Paula Poster' },
        providerId: 'misskey',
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
        throw new Error('Misskey does not use provider media delivery checkpoints')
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
        projectId: 'project-misskey',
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
        objectKey: 'projects/project-misskey/media/representation-0',
    }
}

function executeWith(
    publisher: MisskeyPublisher,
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
        adapter: createMisskeyProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishNote: MisskeyPublisher['publishNote']): MisskeyPublisher {
    return {
        async verifyAccount() {
            return {
                kind: 'success',
                value: {
                    accountId: 'a1b2c3',
                    handle: 'paula',
                    displayName: 'Paula Poster',
                    siteUrl: SITE_URL,
                },
            }
        },
        publishNote,
    }
}

describe('Misskey provider adapter', () => {
    it('publishes the note with the stored access token and optional content', async () => {
        let publishedInput: Parameters<MisskeyPublisher['publishNote']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: 'note42',
                externalUrl: 'https://social.example.test/notes/note42',
            }
        })
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    text: 'A calmer publishing workflow',
                    media: [],
                    visibility: 'followers',
                    cw: 'Spoilers',
                    localOnly: true,
                },
            })
        )

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: 'note42',
            externalUrl: 'https://social.example.test/notes/note42',
        })
        expect(publishedInput).toEqual({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'A calmer publishing workflow',
            visibility: 'followers',
            cw: 'Spoilers',
            localOnly: true,
        })
    })

    it('fails permanently without publishing when the site URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'note42' }
        })
        for (const endpointUrl of [null, 'http://social.example.test', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<MisskeyPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Misskey rejected the access token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the stored credential is not a valid access token', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'note42' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'has space')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media Misskey cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'note42' }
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

    it('fails permanently when the revision has no note text', async () => {
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: '1234' }))
        const { adapter, input } = executeWith(publisher, createTarget({ content: { media: [] } }))

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('misskey')
        expect(adapter.revision).toBe('note-v1')
    })
})
