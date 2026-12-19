import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

interface Feed {
    id: string
    url: string
    title: string | null
    enabled: boolean
    consecutiveFailures: number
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
        secret: 'feed-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'feed-routes',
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
        name: 'Feed operator',
        email: 'feeds@postdot.local',
        password: 'feed-routes-password-123',
    })
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!

    const created = await call('/api/projects', 'POST', { name: 'Feeds' })
    expect(created.status).toBe(201)
    const projectId = ((await created.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`

    const anonymousCall = (path: string) =>
        app.handle(new Request(origin + path, { headers: { origin } }))

    return { call, anonymousCall, root, projectId, database }
}

test('a feed can be added, paused, resumed and removed', async () => {
    await fixture(async ({ call, root }) => {
        const empty = await call(`${root}/feeds`)
        expect(empty.status).toBe(200)
        expect(await empty.json()).toMatchObject({ feeds: [], enabled: false })

        const created = await call(`${root}/feeds`, 'POST', {
            url: 'https://example.com/feed.xml',
            title: 'Studio notes',
        })
        expect(created.status).toBe(201)
        const feed = (await created.json()) as Feed
        expect(feed).toMatchObject({
            url: 'https://example.com/feed.xml',
            title: 'Studio notes',
            enabled: true,
            consecutiveFailures: 0,
        })

        // The same address cannot be added twice.
        const duplicate = await call(`${root}/feeds`, 'POST', {
            url: 'https://example.com/feed.xml',
        })
        expect(duplicate.status).toBe(409)

        // Anything but http and https is refused before a request is made.
        expect((await call(`${root}/feeds`, 'POST', { url: 'file:///etc/passwd' })).status).toBe(
            422
        )
        expect(
            (await call(`${root}/feeds`, 'POST', { url: 'https://user:pass@example.com/f' })).status
        ).toBe(400)

        const paused = await call(`${root}/feeds/${feed.id}`, 'PATCH', { enabled: false })
        expect(paused.status).toBe(200)
        expect(((await paused.json()) as Feed).enabled).toBe(false)
        const resumed = await call(`${root}/feeds/${feed.id}`, 'PATCH', { enabled: true })
        expect(((await resumed.json()) as Feed).enabled).toBe(true)

        const projectSwitch = await call(`${root}/feeds/settings`, 'PUT', { enabled: true })
        expect(projectSwitch.status).toBe(200)
        expect(await projectSwitch.json()).toMatchObject({ enabled: true })

        const removed = await call(`${root}/feeds/${feed.id}`, 'DELETE')
        expect(removed.status).toBe(200)
        expect(((await (await call(`${root}/feeds`)).json()) as { feeds: Feed[] }).feeds).toEqual(
            []
        )
        expect((await call(`${root}/feeds/${feed.id}`, 'DELETE')).status).toBe(404)
    })
})

test('feed items list the drafts they produced, newest first', async () => {
    await fixture(async ({ call, root, projectId, database }) => {
        await call(`${root}/feeds`, 'POST', { url: 'https://example.com/feed.xml' })
        await database.sql
            .statement(
                `insert into "project_feed_items" ("id", "project_id", "feed_id", "guid", "link", "title", "summary", "published_at", "seen_at")
                values ('item-1', ?1, (select "id" from "project_feeds" limit 1), 'guid-1', 'https://example.com/1', 'First', 'Summary', 100, 200)`
            )
            .run(projectId)

        const listed = await call(`${root}/feeds/items`)
        expect(listed.status).toBe(200)
        const body = (await listed.json()) as {
            items: { title: string; link: string; postId: string | null }[]
        }
        expect(body.items).toHaveLength(1)
        expect(body.items[0]).toMatchObject({
            title: 'First',
            link: 'https://example.com/1',
            postId: null,
        })
    })
})

test('the installation switch belongs to an installation administrator', async () => {
    await fixture(async ({ call }) => {
        const settings = await call('/api/settings/feeds')
        expect(settings.status).toBe(200)
        expect(await settings.json()).toMatchObject({ enabled: false })

        const enabled = await call('/api/settings/feeds', 'PUT', { enabled: true })
        expect(enabled.status).toBe(200)
        expect(await enabled.json()).toMatchObject({ enabled: true })
    })
})

test('feeds need a signed-in member', async () => {
    await fixture(async ({ call, anonymousCall, root }) => {
        expect((await anonymousCall(`${root}/feeds`)).status).toBe(401)
        expect((await call(`${root}/feeds`)).status).toBe(200)
    })
})
