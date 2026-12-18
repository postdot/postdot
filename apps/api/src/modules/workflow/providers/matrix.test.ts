import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    matrixChannelProfile,
    type MatrixPublishOutcome,
    type MatrixPublisher,
} from '@postdot/matrix'

import { createMatrixProviderAdapter } from '../../../providers/matrix/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = '[REDACTED]'
const HOMESERVER_URL = 'https://matrix.example.test'
const ROOM_ID = '!abc123:matrix.example.test'
const USER_ID = '@postdot:matrix.example.test'
const EVENT_ID = '$event123:matrix.example.test'

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-matrix',
        projectId: 'project-matrix',
        publicationId: 'publication-matrix',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: matrixChannelProfile,
        content: {
            text: 'A calmer publishing workflow',
            media: [],
        },
        publisherId: 'publisher-matrix',
        channelId: 'channel-matrix',
        channelName: 'Matrix alerts',
        kind: 'matrix',
        credentialId: 'credential-matrix',
        externalAccountId: USER_ID,
        destination: { type: 'channel', id: ROOM_ID, name: 'Announcements' },
        providerId: 'matrix',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: HOMESERVER_URL,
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
        throw new Error('Matrix does not use provider media delivery checkpoints')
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
        projectId: 'project-matrix',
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
        objectKey: 'projects/project-matrix/media/representation-0',
    }
}

function executeWith(
    publisher: MatrixPublisher,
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
        adapter: createMatrixProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishMessage: MatrixPublisher['publishMessage']): MatrixPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: USER_ID,
                    username: USER_ID,
                    homeserverUrl: HOMESERVER_URL,
                    roomId: ROOM_ID,
                    roomName: 'Announcements',
                },
            }
        },
        publishMessage,
    }
}

describe('Matrix provider adapter', () => {
    it('publishes the message with the stored token, homeserver and a stable transaction ID', async () => {
        let publishedInput: Parameters<MatrixPublisher['publishMessage']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: EVENT_ID }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: EVENT_ID,
        })
        expect(publishedInput).toEqual({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'A calmer publishing workflow',
            transactionId: 'postdot-publication-matrix',
        })
    })

    it('reuses the same transaction ID across attempts so Matrix deduplicates retries', async () => {
        const transactionIds: Array<string | undefined> = []
        const publisher = stubPublisher(async input => {
            transactionIds.push(input.transactionId)
            return { type: 'published', externalId: EVENT_ID }
        })

        for (const attempt of [1, 2, 5]) {
            const { adapter, input } = executeWith(publisher, createTarget({ attempt }))
            await expect(adapter.execute(input)).resolves.toMatchObject({ type: 'published' })
        }

        expect(transactionIds).toEqual([
            'postdot-publication-matrix',
            'postdot-publication-matrix',
            'postdot-publication-matrix',
        ])
    })

    it('fails permanently without publishing when the homeserver URL is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: EVENT_ID }
        })
        for (const endpointUrl of [null, 'http://matrix.example.test', 'not a url']) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('fails permanently without publishing when the destination is not a Matrix room', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: EVENT_ID }
        })
        for (const destination of [
            null,
            { type: 'account' as const, id: USER_ID, name: USER_ID },
            { type: 'channel' as const, id: 'general', name: 'general' },
        ]) {
            const { adapter, input } = executeWith(publisher, createTarget({ destination }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on authentication failure', async () => {
        const publisher = stubPublisher(async (): Promise<MatrixPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'authentication_required',
            errorMessage: 'Matrix rejected the access token',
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
            return { type: 'published', externalId: EVENT_ID }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'has space')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media Matrix cannot receive', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: EVENT_ID }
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
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: EVENT_ID }))
        const { adapter, input } = executeWith(publisher, createTarget({ content: { media: [] } }))

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(adapter.contractId).toBe('matrix')
        expect(adapter.revision).toBe('message-v1')
    })
})
