import { expect } from 'bun:test'

import { createAuth } from '@postdot/auth'
import type { ChannelProfileDefinition, PastMessage } from '@postdot/core'
import {
    createAccessStore,
    createManualStore,
    createPastPostsStore,
    type PublisherConnection,
} from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { createApp, type PostdotAppOptions } from '../../app'
import type { HistoryRead, HistoryReader, HistoryRequest } from '../../providers/history-contract'
import type { ProviderFetcher } from '../../providers/worker-context'
import { createPublisherRuntime } from '../publishers/runtime'
import type { PastPictureCopier } from './pictures'
import { createPastPostsRuntime } from './runtime'
import { createPastPostsService } from './service'

export const day = 86_400_000
const origin = 'http://localhost:3000'

export const pastMessage = (id: number, change: Partial<PastMessage> = {}): PastMessage => ({
    externalId: String(id),
    externalUrl: `https://social.example/@ada/${id}`,
    title: null,
    text: `Message ${id}`,
    publishedAt: 1_800_000_000_000 - (1_000 - id) * 60_000,
    visibility: 'public',
    repost: false,
    quote: false,
    replyTo: null,
    pictures: [],
    video: false,
    options: {},
    metrics: {},
    ...change,
})

/** A network whose pages are given by the test, newest message first. */
export function pagedReader(id: string, pages: () => readonly (readonly PastMessage[])[]) {
    const asked: Pick<HistoryRequest, 'cursor' | 'limit' | 'since'>[] = []
    let failure: (() => HistoryRead) | undefined
    const reader: HistoryReader = {
        id,
        pageSize: 40,
        provenance: 'test',
        async read({ cursor, limit, since }) {
            asked.push({ cursor, limit, since })
            const failed = failure?.()
            if (failed !== undefined) return failed
            const at = cursor === null ? 0 : Number(cursor)
            const messages = pages()[at] ?? []
            const last = at + 1 >= pages().length
            return {
                kind: 'page',
                messages,
                cursor: last ? null : String(at + 1),
                read: messages.length,
            }
        },
    }
    return {
        reader,
        asked,
        /** Answers this instead of a page, until it is called without anything. */
        fail(next?: () => HistoryRead) {
            failure = next
        },
    }
}

/** A real database, a real account, and a network under the control of the test. */
export async function pastPostsFixture(
    readers: readonly HistoryReader[],
    more: {
        readonly fetcher?: ProviderFetcher
        readonly app?: Partial<PostdotAppOptions>
    } = {}
) {
    const { database } = await openTestDatabase()
    let clock = 1_800_000_000_000
    const now = () => clock
    const access = createAccessStore(database, { now })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test',
        now,
    })
    const app = createApp({
        database,
        access,
        publisher,
        auth: createAuth(database, {
            baseURL: origin,
            secret: 'past-posts-secret-of-more-than-thirty-two-characters',
            allowAdditionalSignups: true,
        }),
        accountOrigins: [origin],
        manualStore: { now },
        ...more.app,
    })
    async function person(name: string) {
        let cookie = ''
        const call = async (path: string, method = 'GET', body?: unknown) =>
            app.handle(
                new Request(origin + path, {
                    method,
                    headers: { origin, 'content-type': 'application/json', cookie },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const signup = await call('/api/auth/sign-up/email', 'POST', {
            name,
            email: `${name}@postdot.local`,
            password: 'past-posts-password-123',
        })
        expect(signup.status).toBe(200)
        cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!
        return { call, id: ((await signup.json()) as { user: { id: string } }).user.id }
    }
    const owner = await person('owner')
    const made = await owner.call('/api/projects', 'POST', { name: 'Field notes' })
    const projectId = ((await made.json()) as { project: { id: string } }).project.id
    const manual = createManualStore(database, { now })
    const store = createPastPostsStore(database)
    const copies: string[] = []
    const released: string[] = []
    const pictures: PastPictureCopier = {
        async copy(_projectId, _subjectId, url) {
            if (url.includes('missing')) return null
            copies.push(url)
            return `asset-${copies.length}`
        },
        async release(_projectId, _subjectId, assetIds) {
            released.push(...assetIds)
        },
    }
    const errors: unknown[] = []
    const engine = () =>
        createPastPostsRuntime({
            store,
            access,
            publisher,
            pictures,
            readers,
            fetcher: more.fetcher ?? (async () => new Response('', { status: 404 })),
            now,
            onError: error => errors.push(error),
        })
    const service = createPastPostsService({
        store,
        access,
        publisher,
        pictures,
        readers,
        active: async () => true,
        now,
    })

    async function connect(input: {
        readonly network: string
        readonly profile: ChannelProfileDefinition
        readonly accountId?: string
        readonly endpointUrl?: string
        readonly scopes?: readonly string[]
        readonly token?: string
        readonly destination?: PublisherConnection['destination']
    }) {
        const channel = (await manual.createChannel({
            projectId,
            subjectId: owner.id,
            name: input.network,
            profile: input.profile,
        }))!
        const actorId = (await publisher.publisherStore.getProjectActorId(projectId, owner.id))!
        const accountId = input.accountId ?? '42'
        const credential = await publisher.credentialStore.createPublisherCredential({
            projectId,
            connectedByActorId: actorId,
            providerId: input.network,
            externalAccountId: accountId,
            externalAccountName: 'ada',
            scopes: [...(input.scopes ?? ['read'])],
            accessToken: input.token ?? 'secret-token',
            expiresAt: null,
        })
        if (credential.kind !== 'created') throw new Error('The credential was not created')
        const connection = await publisher.publisherStore.createPublisherConnection({
            projectId,
            channelId: channel.id,
            subjectId: owner.id,
            kind: input.network,
            credentialId: credential.credential.id,
            ...(input.endpointUrl === undefined ? {} : { endpointUrl: input.endpointUrl }),
            destination: input.destination ?? { type: 'account', id: accountId, name: 'ada' },
        })
        expect(connection.kind).toBe('created')
        return { channelId: channel.id, credentialId: credential.credential.id }
    }

    return {
        access,
        app,
        connect,
        copies,
        database,
        engine,
        errors,
        manual,
        now,
        owner,
        person,
        projectId,
        publisher,
        released,
        service,
        store,
        wait(ms: number) {
            clock += ms
        },
        async start(channelId: string, input: Partial<Parameters<typeof service.start>[3]> = {}) {
            return service.start(owner.id, projectId, channelId, {
                range: 'all',
                copyPictures: true,
                ...input,
            })
        },
        status: (channelId: string) => service.status(owner.id, projectId, channelId),
        /** The posts of the project with their channels, newest first. */
        async posts() {
            return (await manual.listPublicationSummaries(projectId, owner.id))!.toSorted(
                (one, other) => (other.publishedAt ?? 0) - (one.publishedAt ?? 0)
            )
        },
    }
}

export type PastPostsFixture = Awaited<ReturnType<typeof pastPostsFixture>>
