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
        allowAdditionalSignups: 'members',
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
        // A stand-in DNS: public for ordinary names, private where the test
        // names it, gone where the test wants a resolution failure.
        feedResolveHostname: async hostname => {
            if (hostname === 'missing.example') throw new Error(`ENOTFOUND ${hostname}`)
            if (hostname === 'private.example') return [{ address: '192.168.0.10', family: 4 }]
            if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return [{ address: hostname, family: 4 }]
            return [{ address: '93.184.216.34', family: 4 }]
        },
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

    const signUpUser = async (email: string) => {
        const response = await app.handle(
            new Request(origin + '/api/auth/sign-up/email', {
                method: 'POST',
                headers: { origin, 'content-type': 'application/json' },
                body: JSON.stringify({ name: email, email, password: 'feed-routes-password-123' }),
            })
        )
        expect(response.status).toBe(200)
        const userCookie = response.headers.get('set-cookie')!.split(';', 1)[0]!
        const userCall = (path: string, method = 'GET', body?: unknown) =>
            app.handle(
                new Request(origin + path, {
                    method,
                    headers: { origin, 'content-type': 'application/json', cookie: userCookie },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const row = await database.sql
            .statement<{ readonly id: string }>('select "id" from "user" where "email" = ?1')
            .get(email)
        return { call: userCall, userId: row!.id }
    }

    return { call, anonymousCall, root, projectId, database, access, signUpUser }
}

test('a feed can be added, paused, resumed and removed', async () => {
    await fixture(async ({ call, root }) => {
        const empty = await call(`${root}/feeds`)
        expect(empty.status).toBe(200)
        expect(await empty.json()).toMatchObject({
            feeds: [],
            enabled: false,
            installationEnabled: false,
        })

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

        // Anything but HTTPS is refused before a request is made.
        expect((await call(`${root}/feeds`, 'POST', { url: 'file:///etc/passwd' })).status).toBe(
            422
        )
        expect(
            (await call(`${root}/feeds`, 'POST', { url: 'http://example.com/feed.xml' })).status
        ).toBe(422)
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
    await fixture(async ({ call, root }) => {
        const settings = await call('/api/settings/feeds')
        expect(settings.status).toBe(200)
        expect(await settings.json()).toMatchObject({ enabled: false })
        // A project reader sees the installation switch read-only, so Studio
        // can explain why polling is paused without administrator access.
        expect(await (await call(`${root}/feeds`)).json()).toMatchObject({
            installationEnabled: false,
        })

        const enabled = await call('/api/settings/feeds', 'PUT', { enabled: true })
        expect(enabled.status).toBe(200)
        expect(await enabled.json()).toMatchObject({ enabled: true })
        expect(await (await call(`${root}/feeds`)).json()).toMatchObject({
            installationEnabled: true,
        })
    })
})

test('feeds need a signed-in member', async () => {
    await fixture(async ({ call, anonymousCall, root }) => {
        expect((await anonymousCall(`${root}/feeds`)).status).toBe(401)
        expect((await call(`${root}/feeds`)).status).toBe(200)
    })
})

test('a feed address that is not public HTTPS is refused when it is added', async () => {
    await fixture(async ({ call, root }) => {
        const refused: readonly (readonly [string, string])[] = [
            ['https://private.example/feed.xml', 'network_policy_denied'],
            ['https://10.0.0.5/feed.xml', 'network_policy_denied'],
            ['https://169.254.169.254/latest', 'network_policy_denied'],
            ['https://missing.example/feed.xml', 'network_resolution_failed'],
            ['https://example.com/feed.xml#fragment', 'invalid_url'],
        ]
        for (const [url, code] of refused) {
            const response = await call(`${root}/feeds`, 'POST', { url })
            expect(response.status).toBe(400)
            expect((await response.json()) as { error: { code: string } }).toMatchObject({
                error: { code },
            })
        }
        // Nothing refused was stored for a later poll to pick up.
        const listed = (await (await call(`${root}/feeds`)).json()) as { feeds: unknown[] }
        expect(listed.feeds).toEqual([])
    })
})

test('a viewer can read feeds but cannot change them, and the installation switch needs an admin', async () => {
    await fixture(async ({ call, root, projectId, database, access, signUpUser }) => {
        const created = await call(`${root}/feeds`, 'POST', {
            url: 'https://example.com/feed.xml',
        })
        expect(created.status).toBe(201)
        const feed = (await created.json()) as Feed

        const viewer = await signUpUser('feed-viewer@postdot.local')
        // A second direct signup claims the installation in this fixture, so
        // demote the viewer to the plain member the role check is about.
        await database.sql
            .statement('update "user" set "role" = \'user\' where "id" = ?1')
            .run(viewer.userId)
        await database.sql
            .statement('update "instance_memberships" set "role" = \'member\' where "user_id" = ?1')
            .run(viewer.userId)
        await access.grantProjectUserAccess({
            projectId,
            userId: viewer.userId,
            role: 'viewer',
        })
        expect((await viewer.call(`${root}/feeds`)).status).toBe(200)
        expect(await (await viewer.call(`${root}/feeds`)).json()).toMatchObject({
            canManage: false,
            installationEnabled: false,
        })
        expect((await viewer.call(`${root}/feeds/items`)).status).toBe(200)
        expect(
            (await viewer.call(`${root}/feeds`, 'POST', { url: 'https://example.com/other.xml' }))
                .status
        ).toBe(404)
        expect(
            (await viewer.call(`${root}/feeds/${feed.id}`, 'PATCH', { enabled: false })).status
        ).toBe(404)
        expect((await viewer.call(`${root}/feeds/${feed.id}`, 'DELETE')).status).toBe(404)
        expect((await viewer.call(`${root}/feeds/settings`, 'PUT', { enabled: true })).status).toBe(
            404
        )
        expect((await viewer.call('/api/settings/feeds')).status).toBe(403)
        expect((await viewer.call('/api/settings/feeds', 'PUT', { enabled: true })).status).toBe(
            403
        )

        const stranger = await signUpUser('feed-stranger@postdot.local')
        expect((await stranger.call(`${root}/feeds`)).status).toBe(404)
        expect((await stranger.call(`${root}/feeds/items`)).status).toBe(404)
    })
})
