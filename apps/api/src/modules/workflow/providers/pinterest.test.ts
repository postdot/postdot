import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    pinterestChannelProfile,
    type PinterestPublisher,
    type PinterestPublishOutcome,
} from '@postdot/pinterest'

import { createPinterestProviderAdapter } from '../../../providers/pinterest/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const ACCESS_TOKEN = 'pinterest-access-token-value'
const BOARD_ID = '549755885166'

function createMedia(position = 0): PublisherExecutionMedia {
    const bytes = new Uint8Array([1, 2, 3, 4])
    return {
        id: `execution-media-${position}`,
        projectId: 'project-pinterest',
        executionRevisionId: 'execution-revision-1',
        targetRevisionMediaId: `target-media-${position}`,
        assetId: `asset-${position}`,
        representationId: `representation-${position}`,
        position,
        contentPath: `/media/${position}`,
        role: null,
        accessibilityText: 'A Postdot release image',
        threadPosition: null,
        originalFilename: 'release.png',
        contentType: 'image/png',
        family: 'image',
        byteSize: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        width: 1,
        height: 1,
        durationMs: null,
        storeId: 'local',
        objectKey: `projects/project-pinterest/media/representation-${position}`,
    }
}

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    const media = [createMedia()]
    return {
        jobId: 'job-pinterest',
        projectId: 'project-pinterest',
        publicationId: 'publication-pinterest',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: media.length,
        profile: pinterestChannelProfile,
        content: {
            title: 'Postdot release notes',
            content: 'A calmer publishing workflow',
            media: [{ assetId: 'asset-0', accessibilityText: 'A Postdot release image' }],
        },
        publisherId: 'publisher-pinterest',
        channelId: 'channel-pinterest',
        channelName: 'Pinterest board',
        kind: 'pinterest',
        credentialId: 'credential-pinterest',
        externalAccountId: 'postdot',
        destination: { type: 'channel', id: BOARD_ID, name: 'Release notes' },
        providerId: 'pinterest',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: null,
        authentication: null,
        attempt: 1,
        media,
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
        throw new Error('Pinterest does not use provider media delivery checkpoints')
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

function executeWith(
    publisher: PinterestPublisher,
    target: PublisherExecutionTarget = createTarget(),
    options: {
        readonly accessToken?: string
        readonly resolveMediaUrl?: BuiltInProviderExecutionInput['resolveMediaUrl']
    } = {}
) {
    const credentials = createCredentials(options.accessToken)
    const input: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        providerMediaDeliveryStore: createUncalledDeliveryPort(),
        resolveMediaUrl:
            options.resolveMediaUrl ??
            (async media => `https://media.example.test/${media.assetId}.png?sig=test`),
    }
    return {
        adapter: createPinterestProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishPin: PinterestPublisher['publishPin']): PinterestPublisher {
    return {
        async verifyConnection() {
            return {
                kind: 'success',
                value: {
                    accountId: 'postdot',
                    username: 'postdot',
                    boardId: BOARD_ID,
                    boardName: 'Release notes',
                },
            }
        },
        publishPin,
    }
}

describe('Pinterest provider adapter', () => {
    it('publishes a single-image pin with the board from the destination', async () => {
        let publishedInput: Parameters<PinterestPublisher['publishPin']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: '123',
                externalUrl: 'https://www.pinterest.com/pin/123/',
            }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: '123',
            externalUrl: 'https://www.pinterest.com/pin/123/',
        })
        expect(publishedInput).toEqual({
            accessToken: ACCESS_TOKEN,
            boardId: BOARD_ID,
            title: 'Postdot release notes',
            description: 'A calmer publishing workflow',
            altText: 'A Postdot release image',
            media: {
                kind: 'image_url',
                url: 'https://media.example.test/asset-0.png?sig=test',
            },
        })
        expect(adapter.contractId).toBe('pinterest')
        expect(adapter.revision).toBe('post-v1')
    })

    it('prefers the explicit alt text and link over media accessibility text', async () => {
        let publishedInput: Parameters<PinterestPublisher['publishPin']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: '124' }
        })
        const target = createTarget({
            content: {
                title: 'Postdot release notes',
                link: 'https://example.com/release',
                alt_text: 'Explicit alt text',
                media: [{ assetId: 'asset-0', accessibilityText: 'Media alt text' }],
            },
        })
        const { adapter, input } = executeWith(publisher, target)

        await adapter.execute(input)
        expect(publishedInput?.link).toBe('https://example.com/release')
        expect(publishedInput?.altText).toBe('Explicit alt text')
        expect(publishedInput?.description).toBeUndefined()
    })

    it('publishes a carousel from several resolved image URLs', async () => {
        let publishedInput: Parameters<PinterestPublisher['publishPin']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return { type: 'published', externalId: '125' }
        })
        const target = createTarget({
            media: [createMedia(0), createMedia(1)],
            mediaReferenceCount: 2,
            content: {
                title: 'Postdot release notes',
                media: [{ assetId: 'asset-0' }, { assetId: 'asset-1' }],
            },
        })
        const { adapter, input } = executeWith(publisher, target)

        await adapter.execute(input)
        expect(publishedInput?.media).toEqual({
            kind: 'multiple_image_urls',
            urls: [
                'https://media.example.test/asset-0.png?sig=test',
                'https://media.example.test/asset-1.png?sig=test',
            ],
        })
    })

    it('publishes two channels sharing one credential to their own boards', async () => {
        const publishedInputs: Array<Parameters<PinterestPublisher['publishPin']>[0]> = []
        const publisher = stubPublisher(async input => {
            publishedInputs.push(input)
            return { type: 'published', externalId: '126' }
        })

        await executeWith(publisher).adapter.execute(executeWith(publisher).input)
        const second = executeWith(
            publisher,
            createTarget({
                channelId: 'channel-pinterest-blog',
                destination: { type: 'channel', id: '9988776655', name: 'Blog' },
            })
        )
        await second.adapter.execute(second.input)

        expect(publishedInputs.map(input => input.boardId)).toEqual([BOARD_ID, '9988776655'])
        expect(publishedInputs.map(input => input.accessToken)).toEqual([
            ACCESS_TOKEN,
            ACCESS_TOKEN,
        ])
    })

    it('fails permanently without publishing when the destination is not a board', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '127' }
        })
        for (const destination of [
            { type: 'account' as const, id: 'postdot', name: 'Postdot' },
            { type: 'channel' as const, id: 'not a board', name: 'Bad' },
            null,
        ]) {
            const { adapter, input } = executeWith(publisher, createTarget({ destination }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision has no image or a non-image medium', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '128' }
        })

        const noMedia = executeWith(publisher, createTarget({ media: [], mediaReferenceCount: 0 }))
        expect(await noMedia.adapter.execute(noMedia.input)).toMatchObject({
            type: 'permanent_failure',
        })

        const videoMedia = executeWith(
            publisher,
            createTarget({ media: [{ ...createMedia(), family: 'video' as const }] })
        )
        expect(await videoMedia.adapter.execute(videoMedia.input)).toMatchObject({
            type: 'permanent_failure',
        })
        expect(calls).toBe(0)
    })

    it('fails permanently when signed media delivery is unavailable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '129' }
        })
        const credentials = createCredentials()
        const outcome = await createPinterestProviderAdapter({
            createPublisher: () => publisher,
        }).execute({
            target: createTarget(),
            now,
            credentials: credentials.port,
            providerMediaDeliveryStore: createUncalledDeliveryPort(),
        })
        expect(outcome).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect on unauthorized failure', async () => {
        const publisher = stubPublisher(async (): Promise<PinterestPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'unauthorized',
            errorMessage: 'Pinterest rejected the access token',
        }))
        const { adapter, credentials, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'unauthorized',
        })
        expect(credentials.reconnectCalls).toBe(1)
    })

    it('fails permanently when the stored credential is not a usable token', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: '130' }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), {
            accessToken: 'two words',
        })

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision has no pin title', async () => {
        const publisher = stubPublisher(async () => ({ type: 'published', externalId: '131' }))
        const { adapter, input } = executeWith(
            publisher,
            createTarget({ content: { media: [{ assetId: 'asset-0' }] } })
        )

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
    })
})
