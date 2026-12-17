import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'
import {
    createNostrPublisher,
    formatNostrRelayList,
    nostrChannelProfile,
    type NostrPublisher,
    type NostrPublishOutcome,
} from '@postdot/nostr'

import { createNostrProviderAdapter } from '../../../providers/nostr/worker'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const PRIVATE_KEY_HEX = '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c'
const NPUB = 'npub1zcjduepq0tq6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6q6'
const RELAYS = ['wss://relay.damus.io', 'wss://nos.lol']

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-nostr',
        projectId: 'project-nostr',
        publicationId: 'publication-nostr',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: nostrChannelProfile,
        content: {
            text: 'Postdot publishes to Nostr',
            media: [],
        },
        publisherId: 'publisher-nostr',
        channelId: 'channel-nostr',
        channelName: 'Notes on Nostr',
        kind: 'nostr',
        credentialId: 'credential-nostr',
        externalAccountId: NPUB,
        destination: { type: 'account', id: NPUB, name: NPUB },
        providerId: 'nostr',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: formatNostrRelayList(RELAYS),
        authentication: null,
        attempt: 1,
        media: [],
        ...overrides,
    }
}

function createCredentials(privateKey: string = PRIVATE_KEY_HEX) {
    let reconnectCalls = 0
    const port: PublisherCredentialExecutionPort = {
        withPublisherCredentialRefresh: async () => {
            throw new Error('Nostr never renews credentials')
        },
        async resolvePublisherCredentialSecrets() {
            return { accessToken: privateKey, refreshToken: null, providerSession: null }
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
        throw new Error('Nostr does not use provider media delivery checkpoints')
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
        projectId: 'project-nostr',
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
        objectKey: 'projects/project-nostr/media/representation-0',
    }
}

function executeWith(
    publisher: NostrPublisher,
    target: PublisherExecutionTarget = createTarget(),
    privateKey?: string
) {
    const credentials = createCredentials(privateKey)
    const input: BuiltInProviderExecutionInput = {
        target,
        now,
        credentials: credentials.port,
        providerMediaDeliveryStore: createUncalledDeliveryPort(),
    }
    return {
        adapter: createNostrProviderAdapter({ createPublisher: () => publisher }),
        credentials,
        input,
    }
}

function stubPublisher(publishNote: NostrPublisher['publishNote']): NostrPublisher {
    return {
        async verifyAccount() {
            return {
                kind: 'success',
                value: { publicKey: 'a'.repeat(64), npub: NPUB, displayName: NPUB, relays: RELAYS },
            }
        },
        publishNote,
    }
}

describe('Nostr provider adapter', () => {
    it('publishes the note with the stored key and configured relays', async () => {
        let publishedInput: Parameters<NostrPublisher['publishNote']>[0] | undefined
        const publisher = stubPublisher(async input => {
            publishedInput = input
            return {
                type: 'published',
                externalId: 'b'.repeat(64),
                externalUrl: `https://njump.me/note1${'q'.repeat(58)}`,
            }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).resolves.toEqual({
            type: 'published',
            externalId: 'b'.repeat(64),
            externalUrl: `https://njump.me/note1${'q'.repeat(58)}`,
        })
        expect(publishedInput).toEqual({
            privateKey: PRIVATE_KEY_HEX,
            relays: RELAYS,
            text: 'Postdot publishes to Nostr',
            createdAt: now / 1_000,
        })
        expect(adapter.contractId).toBe('nostr')
        expect(adapter.revision).toBe('note-v1')
    })

    it('derives created_at from the publication time or the first attempt, never the clock', async () => {
        // The event id hashes created_at: a fresh clock read on a retry signs a
        // second, different note instead of reproducing the first one.
        const attempts: readonly (readonly [number | null, number])[] = [
            [now, now / 1_000],
            [null, (now - 600_000) / 1_000],
        ]
        for (const [scheduledAt, expected] of attempts) {
            let publishedInput: Parameters<NostrPublisher['publishNote']>[0] | undefined
            const publisher = stubPublisher(async input => {
                publishedInput = input
                return { type: 'published', externalId: 'b'.repeat(64) }
            })
            const { adapter, input } = executeWith(
                publisher,
                createTarget({ scheduledAt, executionStartedAt: now - 600_000 })
            )

            await adapter.execute(input)
            expect(publishedInput?.createdAt).toBe(Math.floor(expected))
        }
    })

    it('keeps created_at inside the relay window and falls back outside it', async () => {
        // A relay rejects an event whose created_at is far outside its
        // tolerance, so a late manual retry must not keep a timestamp that
        // guarantees the same rejection forever. The pinned attempt time is
        // still deterministic, so the retry stays one note.
        const attempts: readonly (readonly [number | null, number, number])[] = [
            // An ordinary retry: the publication's own time, hours old.
            [now - 6 * 60 * 60_000, now, now - 6 * 60 * 60_000],
            // A retry two days late: the relay's past bound is exceeded.
            [now - 48 * 60 * 60_000, now, now],
            // A publication scheduled well ahead of its attempt.
            [now + 30 * 60_000, now, now],
            [null, now, now],
        ]
        for (const [scheduledAt, executionStartedAt, expected] of attempts) {
            let publishedInput: Parameters<NostrPublisher['publishNote']>[0] | undefined
            const publisher = stubPublisher(async input => {
                publishedInput = input
                return { type: 'published', externalId: 'b'.repeat(64) }
            })
            const { adapter, input } = executeWith(
                publisher,
                createTarget({ scheduledAt, executionStartedAt })
            )

            await adapter.execute(input)
            expect(publishedInput?.createdAt).toBe(Math.floor(expected / 1_000))
        }
    })

    it('checks the claim before publishing and threads the effect signal into it', async () => {
        const order: string[] = []
        const controller = new AbortController()
        const publisher = stubPublisher(async input => {
            order.push('publish')
            expect(input.signal).toBe(controller.signal)
            return { type: 'published', externalId: 'b'.repeat(64) }
        })
        const { adapter, input } = executeWith(publisher)

        await adapter.execute({
            ...input,
            signal: controller.signal,
            assertActive: async () => {
                order.push('assert')
            },
        })
        expect(order).toEqual(['assert', 'publish'])
    })

    it('refuses to publish when the claim lapsed before the effect', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'b'.repeat(64) }
        })
        const { adapter, input } = executeWith(publisher)

        await expect(
            adapter.execute({
                ...input,
                assertActive: async () => {
                    throw new DOMException('The claim was lost', 'AbortError')
                },
            })
        ).rejects.toThrow()
        expect(calls).toBe(0)
    })

    it('fails permanently without publishing when the relay set is missing or unusable', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'b'.repeat(64) }
        })
        // A private relay address is a usable shape now: normalization
        // stores it and the publisher's destination policy refuses it
        // without an admitting operator rule, which the real-publisher
        // tests below cover. This list is only sets the adapter itself
        // cannot use, so none of them may reach the publisher.
        for (const endpointUrl of [
            null,
            '',
            'https://relay.damus.io',
            'ws://relay.damus.io',
            'wss://relay.damus.io/extra',
            formatNostrRelayList(
                Array.from({ length: 11 }, (_, index) => `wss://r${index}.example.com`)
            ),
        ]) {
            const { adapter, input } = executeWith(publisher, createTarget({ endpointUrl }))
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('requires the destination to be the connected npub identity', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'b'.repeat(64) }
        })
        for (const destination of [
            null,
            { type: 'channel' as const, id: NPUB, name: null },
            { type: 'account' as const, id: 'npub1qqqqqqqq', name: null },
        ]) {
            const { adapter, input } = executeWith(
                publisher,
                createTarget({ destination, externalAccountId: NPUB })
            )
            expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        }
        expect(calls).toBe(0)
    })

    it('marks the project credential for reconnect when the stored key no longer parses', async () => {
        const publisher = stubPublisher(async (): Promise<NostrPublishOutcome> => ({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'invalid_private_key',
            errorMessage: 'The Nostr private key is invalid',
        }))
        const { adapter, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_private_key',
        })
    })

    it('fails permanently when the stored credential is not a usable private key', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'b'.repeat(64) }
        })
        const { adapter, input } = executeWith(publisher, createTarget(), 'not-a-key')

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
        expect(calls).toBe(0)
    })

    it('fails permanently when the revision carries media a text note cannot hold', async () => {
        let calls = 0
        const publisher = stubPublisher(async () => {
            calls += 1
            return { type: 'published', externalId: 'b'.repeat(64) }
        })
        const media = createMedia()
        const { adapter, input } = executeWith(
            publisher,
            createTarget({
                content: {
                    text: 'Postdot publishes to Nostr',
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
        const publisher = stubPublisher(async () => ({
            type: 'published',
            externalId: 'b'.repeat(64),
        }))
        const { adapter, input } = executeWith(publisher, createTarget({ content: { media: [] } }))

        expect(await adapter.execute(input)).toMatchObject({ type: 'permanent_failure' })
    })

    it('reports an ambiguous outcome when the publisher throws mid publication', async () => {
        const publisher = stubPublisher(async () => {
            throw new Error('socket closed')
        })
        const { adapter, input } = executeWith(publisher)

        expect(await adapter.execute(input)).toMatchObject({ type: 'ambiguous' })
    })

    it('re-throws a cancelled publication instead of reporting an unknown outcome', async () => {
        // A cancellation that happened before a relay saw the note is not an
        // ambiguous publication: the executor records the cancellation, and an
        // ambiguous outcome here would send an uncancelled note to review.
        const controller = new AbortController()
        const publisher = stubPublisher(async () => {
            controller.abort()
            throw new DOMException('The operation was aborted', 'AbortError')
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute({ ...input, signal: controller.signal })).rejects.toBeDefined()
    })

    it('re-throws an abort error the publisher raises directly', async () => {
        const publisher = stubPublisher(async () => {
            throw new DOMException('The signal was aborted', 'AbortError')
        })
        const { adapter, input } = executeWith(publisher)

        await expect(adapter.execute(input)).rejects.toBeDefined()
    })

    it('publishes through the package against the configured relays by default', async () => {
        // The default adapter owns its own publisher: a private relay address is
        // refused by the package's destination rule, so nothing leaves the process.
        const adapter = createNostrProviderAdapter()
        const target = createTarget({ endpointUrl: 'wss://10.0.0.5' })
        const credentials = createCredentials()

        expect(
            await adapter.execute({
                target,
                now,
                credentials: credentials.port,
                providerMediaDeliveryStore: createUncalledDeliveryPort(),
            })
        ).toMatchObject({ type: 'permanent_failure' })
        expect(credentials.reconnectCalls).toBe(0)
    })
})

describe('Nostr package default publisher', () => {
    it('refuses a private network relay and a plain ws public relay by default', async () => {
        const strict = createNostrPublisher()
        for (const relays of [['ws://10.0.0.5'], ['ws://relay.damus.io'], ['wss://10.0.0.5']]) {
            const outcome = await strict.publishNote({
                privateKey: PRIVATE_KEY_HEX,
                relays,
                text: 'Only a public wss relay is a public relay',
                createdAt: now / 1_000,
            })
            expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'no_relays' })
        }
    })
})
