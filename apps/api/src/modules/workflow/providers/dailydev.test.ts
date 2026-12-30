import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import {
    createDailydevPublisher,
    dailydevChannelProfile,
    type DailydevFetcher,
} from '@postdot/dailydev'
import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'

import { dailydevEdit } from '../../../providers/dailydev/edit'
import { createDailydevAdapters } from '../../../providers/dailydev/module'
import { dailydevRemoval } from '../../../providers/dailydev/removal'
import { createDailydevProviderAdapter } from '../../../providers/dailydev/worker'
import type { ProviderWorkerContext } from '../../../providers/worker-context'
import type {
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
    PublisherCredentialExecutionPort,
} from './registry'

const now = 1_800_000_000_000
const TOKEN = 'dailydev-project-token-that-must-not-leak'

type FakeHandler = (req: Request, path: string, body: unknown) => Response | Promise<Response>
let activeHandler: FakeHandler = () => Response.json({ error: 'unconfigured' }, { status: 500 })
let server: ReturnType<typeof Bun.serve>

beforeAll(() => {
    server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(req) {
            const url = new URL(req.url)
            const body =
                req.method === 'POST' || req.method === 'PATCH'
                    ? await req.json().catch(() => null)
                    : null
            return activeHandler(req, url.pathname + url.search, body)
        },
    })
})

afterAll(async () => {
    await server.stop(true)
})

function localFakeFetcher(): DailydevFetcher {
    return (input, init) => {
        const url = new URL(String(input))
        const target = new URL(url.pathname.replace(/^\/public\/v1/, '') + url.search, server.url)
        return fetch(target, init)
    }
}

function createTarget(overrides: Partial<PublisherExecutionTarget> = {}): PublisherExecutionTarget {
    return {
        jobId: 'job-dailydev',
        projectId: 'project-dailydev',
        publicationId: 'publication-dailydev',
        scheduledAt: now,
        executionStartedAt: now,
        executionRevisionId: 'execution-revision-1',
        profileVersionId: 'profile-version-1',
        mediaReferenceCount: 0,
        profile: dailydevChannelProfile,
        content: {
            title: 'Postdot release notes',
            content: '# A calmer publishing workflow',
            media: [],
        },
        publisherId: 'publisher-dailydev',
        channelId: 'channel-dailydev',
        channelName: 'daily.dev posts',
        kind: 'dailydev',
        credentialId: 'credential-dailydev',
        externalAccountId: 'user-1',
        destination: { type: 'account', id: 'user-1', name: 'Postdot' },
        providerId: 'dailydev',
        credentialState: 'active',
        credentialExpiresAt: null,
        endpointUrl: null,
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
            return { accessToken: TOKEN, refreshToken: null, providerSession: null }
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
        throw new Error('daily.dev does not use provider media delivery checkpoints')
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

function createCoverMedia(contentType = 'image/png'): PublisherExecutionMedia {
    const bytes = new Uint8Array([1, 2, 3, 4])
    return {
        id: 'execution-media-0',
        projectId: 'project-dailydev',
        executionRevisionId: 'execution-revision-1',
        targetRevisionMediaId: 'target-media-0',
        assetId: 'asset-0',
        representationId: 'representation-0',
        position: 0,
        contentPath: '/media/0',
        role: null,
        accessibilityText: 'Cover image',
        threadPosition: null,
        originalFilename: 'cover.png',
        contentType,
        family: 'image',
        byteSize: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        width: 1200,
        height: 630,
        durationMs: null,
        storeId: 'local',
        objectKey: 'projects/project-dailydev/media/representation-0',
    }
}

function runWithServer(
    target: PublisherExecutionTarget = createTarget(),
    resolveMediaUrl?: BuiltInProviderExecutionInput['resolveMediaUrl'],
    fetcher: DailydevFetcher = localFakeFetcher()
) {
    const credentials = createCredentials()
    const adapter = createDailydevProviderAdapter({
        createPublisher: () =>
            createDailydevPublisher({
                baseUrl: `${server.url.toString().replace(/\/$/, '')}/public/v1`,
                fetcher,
            }),
    })
    return {
        credentials,
        promise: adapter.execute({
            target,
            now,
            credentials: credentials.port,
            ...(resolveMediaUrl === undefined ? {} : { resolveMediaUrl }),
            providerMediaDeliveryStore: createUncalledDeliveryPort(),
        }),
    }
}

describe('daily.dev provider adapter', () => {
    it('registers the exact post-v1 worker revision', () => {
        const adapters = createDailydevAdapters({} as ProviderWorkerContext)
        expect(adapters.map(a => `${a.providerId}:${a.contractId}:${a.revision}`)).toEqual([
            'dailydev:dailydev:post-v1',
        ])
    })

    it('publishes a written post with cover image to the fake server', async () => {
        let received: { path: string; body: unknown; auth: string | null } | undefined
        activeHandler = (req, path, body) => {
            received = { path, body, auth: req.headers.get('authorization') }
            return Response.json({
                data: {
                    id: 'post-42',
                    status: 'published',
                    url: 'https://app.daily.dev/posts/post-42',
                },
            })
        }

        const media = createCoverMedia('image/png')
        const outcome = await runWithServer(
            createTarget({
                media: [media],
                mediaReferenceCount: 1,
                content: {
                    title: 'Release notes',
                    content: '# Shipped',
                    media: [{ assetId: media.assetId }],
                },
            }),
            async () => 'https://media.example.test/cover.png'
        ).promise

        expect(outcome).toEqual({
            type: 'published',
            externalId: 'post-42',
            externalUrl: 'https://app.daily.dev/posts/post-42',
        })
        expect(received).toEqual({
            path: '/profile/posts',
            auth: `Bearer ${TOKEN}`,
            body: {
                title: 'Release notes',
                content: '# Shipped',
                imageUrl: 'https://media.example.test/cover.png',
            },
        })
    })

    it('treats pending squad moderation as ambiguous and never retries', async () => {
        let calls = 0
        activeHandler = (_req, path) => {
            calls += 1
            expect(path).toBe('/squads/squad-7/posts')
            return Response.json({
                data: { id: 'pending-77', status: 'pending', url: null },
            })
        }

        const outcome = await runWithServer(
            createTarget({
                destination: { type: 'channel', id: 'squad-7', name: 'Postdot Squad' },
                content: {
                    url: 'https://example.com/release',
                    commentary: 'New release is out',
                    media: [],
                },
            })
        ).promise

        expect(calls).toBe(1)
        expect(outcome).toMatchObject({
            type: 'ambiguous',
            code: 'pending_moderation',
            pendingId: 'pending-77',
        })
    })

    it('returns permanent failure with upstream reason on 400 and never leaks the token', async () => {
        activeHandler = () =>
            Response.json(
                { error: 'bad_request', message: `Unsupported image format for ${TOKEN}` },
                { status: 400 }
            )

        const outcome = await runWithServer().promise
        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'invalid_request',
        })
        expect(JSON.stringify(outcome)).toContain('Unsupported image format')
        expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    })

    it('marks the credential for reconnection on 401', async () => {
        activeHandler = () =>
            Response.json({ error: 'unauthorized', message: 'Invalid token' }, { status: 401 })

        const run = runWithServer()
        const outcome = await run.promise
        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            code: 'authentication_required',
        })
        expect(run.credentials.reconnectCalls).toBe(1)
    })

    it('returns retryable failure with retryAfterMs on 429', async () => {
        activeHandler = () =>
            Response.json(
                { error: 'rate_limited', message: 'Quota reached', retryAfter: 60 },
                { status: 429, headers: { 'retry-after': '120' } }
            )

        const outcome = await runWithServer().promise
        expect(outcome).toMatchObject({
            type: 'retryable_failure',
            effectOccurred: false,
            code: 'rate_limited',
            retryAfterMs: 120_000,
        })
    })

    it('returns ambiguous on a cut connection after sending', async () => {
        const outcome = await runWithServer(createTarget(), undefined, async () => {
            throw new Error(`ECONNRESET ${TOKEN}`)
        }).promise
        expect(outcome).toMatchObject({
            type: 'ambiguous',
            code: 'network_failure',
        })
        expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    })

    it('returns permanent failure when the person left the squad (403/404)', async () => {
        activeHandler = () =>
            Response.json(
                { error: 'forbidden', message: 'Not a member of this squad' },
                { status: 403 }
            )

        const outcome = await runWithServer(
            createTarget({
                destination: { type: 'channel', id: 'squad-left', name: 'Old Squad' },
            })
        ).promise
        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'forbidden',
        })
        expect(JSON.stringify(outcome)).toContain('Not a member')
    })

    it('allows editing written posts and refuses editing shared links', () => {
        expect(
            dailydevEdit.describe({
                externalId: 'post-1',
                content: { title: 'Title', content: 'Body', media: [] },
            })
        ).toEqual({
            fields: ['title', 'text'],
            content: { title: 'Title', text: 'Body' },
            maxTextLength: 20_000,
        })

        expect(
            dailydevEdit.describe({
                externalId: 'post-2',
                content: { url: 'https://example.com', media: [] },
            })
        ).toEqual({ error: 'Shared links cannot be edited on daily.dev' })

        const request = dailydevEdit.prepareRequest(
            {
                projectId: 'p-1',
                channelId: 'c-1',
                publicationId: 'pub-1',
                connectionId: 'conn-1',
                credentialId: 'cred-1',
                externalAccountId: 'user-1',
                destinationType: 'account',
                destinationId: 'user-1',
                endpointUrl: null,
                scopes: [],
                externalUrl: null,
                externalId: 'post-1',
                content: { title: 'Title', content: 'Body', media: [] },
            },
            TOKEN,
            { title: 'Updated title', text: 'Updated body' },
            undefined,
            now
        )
        expect(request).toMatchObject({
            url: 'https://api.daily.dev/public/v1/posts/post-1',
            method: 'PATCH',
            body: { title: 'Updated title', content: 'Updated body' },
        })
    })

    it('removes a recorded post via DELETE', async () => {
        let method: string | undefined
        const outcome = await dailydevRemoval.removePublication(
            {
                projectId: 'p-1',
                channelId: 'c-1',
                publicationId: 'pub-1',
                connectionId: 'conn-1',
                credentialId: 'cred-1',
                externalAccountId: 'user-1',
                destinationType: 'channel',
                destinationId: 'squad-1',
                endpointUrl: null,
                scopes: [],
                externalUrl: null,
                items: [{ externalId: 'post-99' }],
            },
            {
                publisher: {
                    credentialStore: {
                        resolvePublisherCredentialSecrets: async () => ({
                            accessToken: TOKEN,
                            refreshToken: null,
                            providerSession: null,
                        }),
                    },
                } as never,
                signal: new AbortController().signal,
                now,
                stillEligible: async () => true,
                onEffectStart: async () => true,
                fetcher: async (_input, init) => {
                    method = init?.method
                    return Response.json({ success: true })
                },
            }
        )
        expect(method).toBe('DELETE')
        expect(outcome).toMatchObject({ type: 'removed' })
    })
})
