import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { blueskyChannelProfile } from '@postdot/bluesky'
import type { ChannelProfileDefinition } from '@postdot/core'
import { createAccessStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { mastodonChannelProfile } from '@postdot/mastodon'
import { misskeyChannelProfile } from '@postdot/misskey'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

interface RecordedRequest {
    readonly url: string
    readonly init?: RequestInit
}

async function fixture() {
    const database = (await openTestDatabase()).database
    const origin = 'http://localhost:3000'
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'composer-test-secret-with-at-least-32-characters',
        allowAdditionalSignups: true,
    })
    let clock = 1_800_000_000_000
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test',
        now: () => clock,
    })
    const access = createAccessStore(database)
    const requests: RecordedRequest[] = []
    const responses = new Map<string, () => Response>()
    const composerFetcher = async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        requests.push({ url, init })
        const respond = [...responses.entries()].find(([prefix]) => url.startsWith(prefix))?.[1]
        if (respond === undefined) return new Response('not found', { status: 404 })
        return respond()
    }
    const app = createApp({
        database,
        auth,
        publisher,
        access,
        composerFetcher,
        manualStore: { now: () => ++clock },
    })
    async function request(path: string, cookie = '', method = 'GET', data?: unknown) {
        return app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    origin,
                    cookie,
                    ...(data === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(data === undefined ? {} : { body: JSON.stringify(data) }),
            })
        )
    }
    async function signup(email: string) {
        const response = await request('/api/auth/sign-up/email', '', 'POST', {
            name: 'Composer member',
            email,
            password: 'composer-fixture-password',
        })
        expect(response.status).toBe(200)
        return {
            cookie: response.headers.get('set-cookie')!.split(';')[0]!,
            id: ((await response.json()) as { user: { id: string } }).user.id,
        }
    }
    const owner = await signup('composer-owner@postdot.local')
    const made = await request('/api/projects', owner.cookie, 'POST', { name: 'Composer' })
    expect(made.status).toBe(201)
    const { project } = (await made.json()) as { project: { id: string } }
    const manual = createManualStore(database)

    async function connectChannel(
        name: string,
        profile: ChannelProfileDefinition,
        providerId: string,
        endpointUrl: string
    ) {
        const channel = (await manual.createChannel({
            projectId: project.id,
            subjectId: owner.id,
            name,
            profile,
        }))!
        const actorId = await publisher.publisherStore.getProjectActorId(project.id, owner.id)
        expect(actorId).not.toBeNull()
        // Bluesky destinations are DIDs; the fediverse providers use account ids.
        const accountId = providerId === 'bluesky' ? 'did:plc:alice' : `${providerId}-account`
        const credential = await publisher.credentialStore.createPublisherCredential({
            projectId: project.id,
            connectedByActorId: actorId!,
            providerId,
            externalAccountId: accountId,
            externalAccountName: 'composer-account',
            scopes: ['read'],
            accessToken: 'secret-token',
            expiresAt: null,
        })
        expect(credential.kind).toBe('created')
        if (credential.kind !== 'created') throw new Error('credential not created')
        const connection = await publisher.publisherStore.createPublisherConnection({
            projectId: project.id,
            channelId: channel.id,
            subjectId: owner.id,
            kind: providerId,
            credentialId: credential.credential.id,
            // Bluesky connections store no endpoint: their policy normalizes none.
            ...(providerId === 'bluesky' ? {} : { endpointUrl }),
            destination: {
                type: 'account',
                id: accountId,
                name: 'composer-account',
            },
        })
        expect(connection.kind).toBe('created')
        return channel
    }

    return {
        database,
        owner,
        projectId: project.id,
        request,
        requests,
        responses,
        connectChannel,
        advanceClock(ms: number) {
            clock += ms
        },
    }
}

test('custom emoji are read through the channel connection and cached per origin', async () => {
    const f = await fixture()
    try {
        const channel = await f.connectChannel(
            'Mastodon',
            mastodonChannelProfile,
            'mastodon',
            'https://social.example'
        )
        f.responses.set('https://social.example/api/v1/custom_emojis', () =>
            Response.json([
                {
                    shortcode: 'party',
                    url: 'https://social.example/emoji/party.gif',
                    static_url: 'https://social.example/emoji/party.png',
                    visible_in_picker: true,
                    category: 'Cats',
                },
                {
                    shortcode: 'wave',
                    url: 'https://social.example/emoji/wave.gif',
                    static_url: 'https://social.example/emoji/wave.png',
                    visible_in_picker: true,
                    category: null,
                },
            ])
        )
        const path = `/api/projects/${f.projectId}/channels/${channel.id}/composer/emoji`
        const first = await f.request(path, f.owner.cookie)
        expect(first.status).toBe(200)
        expect(await first.json()).toEqual({
            provider: 'mastodon',
            instance: 'social.example',
            emojis: [
                {
                    shortcode: 'party',
                    imageUrl: 'https://social.example/emoji/party.gif',
                    staticImageUrl: 'https://social.example/emoji/party.png',
                    category: 'Cats',
                },
                {
                    shortcode: 'wave',
                    imageUrl: 'https://social.example/emoji/wave.gif',
                    staticImageUrl: 'https://social.example/emoji/wave.png',
                    category: null,
                },
            ],
        })
        expect(f.requests).toHaveLength(1)
        const headers = new Headers(f.requests[0]?.init?.headers)
        expect(headers.get('authorization')).toBe('Bearer secret-token')

        // A second read inside the TTL never reaches the server again.
        const second = await f.request(path, f.owner.cookie)
        expect(second.status).toBe(200)
        expect(f.requests).toHaveLength(1)

        // Past the TTL the origin is re-read.
        f.advanceClock(6 * 60 * 60 * 1_000 + 1)
        const third = await f.request(path, f.owner.cookie)
        expect(third.status).toBe(200)
        expect(f.requests).toHaveLength(2)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('custom emoji come from the Misskey emojis endpoint without a credential', async () => {
    const f = await fixture()
    try {
        const channel = await f.connectChannel(
            'Misskey',
            misskeyChannelProfile,
            'misskey',
            'https://misskey.example'
        )
        f.responses.set('https://misskey.example/api/emojis', () =>
            Response.json([
                {
                    id: 'a1',
                    name: 'wave',
                    url: 'https://misskey.example/emoji/wave.gif',
                    category: 'Cats',
                },
            ])
        )
        const response = await f.request(
            `/api/projects/${f.projectId}/channels/${channel.id}/composer/emoji`,
            f.owner.cookie
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            provider: 'misskey',
            instance: 'misskey.example',
            emojis: [
                {
                    shortcode: 'wave',
                    imageUrl: 'https://misskey.example/emoji/wave.gif',
                    staticImageUrl: 'https://misskey.example/emoji/wave.gif',
                    category: 'Cats',
                },
            ],
        })
        const sent = f.requests[0]
        expect(sent?.url).toBe('https://misskey.example/api/emojis')
        expect(sent?.init?.method).toBe('POST')
        expect(new Headers(sent?.init?.headers).get('authorization')).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('mention suggestions search Mastodon accounts with the channel token', async () => {
    const f = await fixture()
    try {
        const channel = await f.connectChannel(
            'Mastodon',
            mastodonChannelProfile,
            'mastodon',
            'https://social.example'
        )
        f.responses.set('https://social.example/api/v2/search', () =>
            Response.json({
                accounts: [
                    {
                        id: '1',
                        acct: 'alice',
                        display_name: 'Alice',
                        avatar: 'https://social.example/avatars/alice.png',
                        url: 'https://social.example/@alice',
                    },
                    {
                        id: '2',
                        acct: 'bob@remote.example',
                        display_name: 'Bob',
                        avatar: 'https://social.example/avatars/bob.png',
                        url: 'https://social.example/@bob@remote.example',
                    },
                ],
            })
        )
        const response = await f.request(
            `/api/projects/${f.projectId}/channels/${channel.id}/composer/mentions?q=al`,
            f.owner.cookie
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            provider: 'mastodon',
            suggestions: [
                {
                    id: '1',
                    handle: 'alice',
                    displayName: 'Alice',
                    avatarUrl: 'https://social.example/avatars/alice.png',
                },
                {
                    id: '2',
                    handle: 'bob@remote.example',
                    displayName: 'Bob',
                    avatarUrl: 'https://social.example/avatars/bob.png',
                },
            ],
        })
        const url = new URL(f.requests[0]!.url)
        expect(url.pathname).toBe('/api/v2/search')
        expect(url.searchParams.get('type')).toBe('accounts')
        expect(url.searchParams.get('resolve')).toBe('false')
        expect(url.searchParams.get('q')).toBe('al')
        expect(new Headers(f.requests[0]?.init?.headers).get('authorization')).toBe(
            'Bearer secret-token'
        )
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('mention suggestions use the public Bluesky AppView without a credential', async () => {
    const f = await fixture()
    try {
        const channel = await f.connectChannel(
            'Bluesky',
            blueskyChannelProfile,
            'bluesky',
            'https://bsky.social'
        )
        f.responses.set(
            'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead',
            () =>
                Response.json({
                    actors: [
                        {
                            did: 'did:plc:alice',
                            handle: 'alice.bsky.social',
                            displayName: 'Alice',
                            avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/1',
                        },
                    ],
                })
        )
        const response = await f.request(
            `/api/projects/${f.projectId}/channels/${channel.id}/composer/mentions?q=al`,
            f.owner.cookie
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            provider: 'bluesky',
            suggestions: [
                {
                    id: 'did:plc:alice',
                    handle: 'alice.bsky.social',
                    displayName: 'Alice',
                    avatarUrl: 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/1',
                },
            ],
        })
        expect(new Headers(f.requests[0]?.init?.headers).get('authorization')).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('the composer reads fail closed for unknown channels, missing connections and unsupported providers', async () => {
    const f = await fixture()
    try {
        const bluesky = await f.connectChannel(
            'Bluesky',
            blueskyChannelProfile,
            'bluesky',
            'https://bsky.social'
        )
        // Bluesky has no custom emoji endpoint.
        const emoji = await f.request(
            `/api/projects/${f.projectId}/channels/${bluesky.id}/composer/emoji`,
            f.owner.cookie
        )
        expect(emoji.status).toBe(404)

        // Misskey has no mention search in this surface.
        const misskey = await f.connectChannel(
            'Misskey',
            misskeyChannelProfile,
            'misskey',
            'https://misskey.example'
        )
        const mentions = await f.request(
            `/api/projects/${f.projectId}/channels/${misskey.id}/composer/mentions?q=al`,
            f.owner.cookie
        )
        expect(mentions.status).toBe(404)

        // A channel without a connection answers not found.
        const unconnected = (await createManualStore(f.database).createChannel({
            projectId: f.projectId,
            subjectId: f.owner.id,
            name: 'Unconnected',
            profile: mastodonChannelProfile,
        }))!
        const noConnection = await f.request(
            `/api/projects/${f.projectId}/channels/${unconnected.id}/composer/emoji`,
            f.owner.cookie
        )
        expect(noConnection.status).toBe(404)

        // A short query is refused by the contract.
        const short = await f.request(
            `/api/projects/${f.projectId}/channels/${bluesky.id}/composer/mentions?q=a`,
            f.owner.cookie
        )
        expect(short.status).toBe(422)

        // A stranger gets nothing.
        const stranger = await f.request(
            `/api/projects/${f.projectId}/channels/${bluesky.id}/composer/emoji`,
            ''
        )
        expect(stranger.status).toBe(401)
        expect(f.requests).toHaveLength(0)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a provider failure answers 502 and is not cached', async () => {
    const f = await fixture()
    try {
        const channel = await f.connectChannel(
            'Mastodon',
            mastodonChannelProfile,
            'mastodon',
            'https://social.example'
        )
        f.responses.set(
            'https://social.example/api/v1/custom_emojis',
            () => new Response('', { status: 503 })
        )
        const path = `/api/projects/${f.projectId}/channels/${channel.id}/composer/emoji`
        const failed = await f.request(path, f.owner.cookie)
        expect(failed.status).toBe(502)
        expect(f.requests).toHaveLength(1)
        // The failure did not poison the cache: a recovery is fetched again.
        f.responses.set('https://social.example/api/v1/custom_emojis', () => Response.json([]))
        const recovered = await f.request(path, f.owner.cookie)
        expect(recovered.status).toBe(200)
        expect(f.requests).toHaveLength(2)
    } finally {
        await closeTestDatabase(f.database)
    }
})
