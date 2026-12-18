import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

interface ChannelSetItem {
    id: string
    name: string
    channelIds: string[]
    activeChannelIds: string[]
    revision: number
}

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const f = await setup()
    try {
        await run(f)
    } finally {
        await closeTestDatabase(f.database)
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'channel-set-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'channel-set-routes',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
    })
    let cookie = ''
    const call = (path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )

    const signup = await call('/api/auth/sign-up/email', 'POST', {
        name: 'Set operator',
        email: 'channel-sets@postdot.local',
        password: 'channel-set-password-123',
    })
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!

    const created = await call('/api/projects', 'POST', { name: 'Sets' })
    expect(created.status).toBe(201)
    const projectId = ((await created.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`

    const channels: { id: string; revision: number }[] = []
    for (const name of ['Newsletter', 'Social', 'Archive me']) {
        const response = await call(`${root}/channels`, 'POST', { name })
        expect(response.status).toBe(201)
        const channel = ((await response.json()) as { channel: { id: string; revision: number } })
            .channel
        channels.push({ id: channel.id, revision: channel.revision })
    }

    const list = async () => {
        const response = await call(`${root}/channel-sets`)
        return { response, body: (await response.json()) as { channelSets: ChannelSetItem[] } }
    }

    return { call, root, channels, list, database }
}

test('create, rename and delete a channel set', async () => {
    await fixture(async ({ call, root, channels, list }) => {
        const created = await call(`${root}/channel-sets`, 'POST', {
            name: 'Weekly newsletter',
            channelIds: [channels[0]!.id, channels[1]!.id],
        })
        expect(created.status).toBe(201)
        const set = (await created.json()) as ChannelSetItem
        expect(set.name).toBe('Weekly newsletter')
        expect(set.channelIds).toEqual([channels[0]!.id, channels[1]!.id].sort())
        expect(set.activeChannelIds).toEqual(set.channelIds)
        expect(set.revision).toBe(1)

        const renamed = await call(`${root}/channel-sets/${set.id}`, 'PATCH', {
            name: 'All socials',
            revision: set.revision,
        })
        expect(renamed.status).toBe(200)
        const updated = (await renamed.json()) as ChannelSetItem
        expect(updated.name).toBe('All socials')
        expect(updated.revision).toBe(2)
        expect(updated.channelIds).toEqual(set.channelIds)

        const removed = await call(
            `${root}/channel-sets/${set.id}?revision=${updated.revision}`,
            'DELETE'
        )
        expect(removed.status).toBe(200)
        expect((await list()).body.channelSets).toEqual([])
        // A retry after a lost response is not an error.
        expect((await call(`${root}/channel-sets/${set.id}`, 'DELETE')).status).toBe(200)
    })
})

test('a set skips a channel that was archived after the set was written', async () => {
    await fixture(async ({ call, root, channels, list }) => {
        const created = await call(`${root}/channel-sets`, 'POST', {
            name: 'Everything',
            channelIds: [channels[0]!.id, channels[2]!.id],
        })
        expect(created.status).toBe(201)
        const set = (await created.json()) as ChannelSetItem

        const archived = await call(`${root}/channels/${channels[2]!.id}/archive`, 'POST', {
            expectedRevision: channels[2]!.revision,
        })
        expect(archived.status).toBe(200)

        const { body } = await list()
        const listed = body.channelSets.find(entry => entry.id === set.id)!
        // The stored list keeps the archived channel; what one click selects skips it.
        expect(listed.channelIds).toContain(channels[2]!.id)
        expect(listed.activeChannelIds).toEqual([channels[0]!.id])
    })
})

test('a set refuses channels outside the project and stale revisions', async () => {
    await fixture(async ({ call, root, channels }) => {
        const other = await call('/api/projects', 'POST', { name: 'Other' })
        const otherProjectId = ((await other.json()) as { project: { id: string } }).project.id
        const foreign = await call(`/api/projects/${otherProjectId}/channels`, 'POST', {
            name: 'Foreign',
        })
        const foreignId = ((await foreign.json()) as { channel: { id: string } }).channel.id

        const refused = await call(`${root}/channel-sets`, 'POST', {
            name: 'Bad set',
            channelIds: [foreignId],
        })
        expect(refused.status).toBe(400)
        expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
            'channel_set_invalid'
        )

        const created = await call(`${root}/channel-sets`, 'POST', {
            name: 'Mine',
            channelIds: [channels[0]!.id],
        })
        const set = (await created.json()) as ChannelSetItem
        const stale = await call(`${root}/channel-sets/${set.id}`, 'PATCH', {
            name: 'Stale',
            revision: set.revision + 1,
        })
        expect(stale.status).toBe(409)
        expect(((await stale.json()) as { error: { code: string } }).error.code).toBe(
            'channel_set_changed'
        )

        // Renaming keeps a channel that left the project after the set was written.
        const archived = await call(`${root}/channels/${channels[0]!.id}/archive`, 'POST', {
            expectedRevision: channels[0]!.revision,
        })
        expect(archived.status).toBe(200)
        const renamed = await call(`${root}/channel-sets/${set.id}`, 'PATCH', {
            name: 'Kept',
            revision: set.revision,
        })
        expect(renamed.status).toBe(200)
        expect(((await renamed.json()) as ChannelSetItem).channelIds).toEqual([channels[0]!.id])
    })
})
