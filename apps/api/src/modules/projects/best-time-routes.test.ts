import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const hour = 60 * 60 * 1000
const day = 24 * hour
const week = 7 * day

/** The app clock: a Friday. All seeded posts are before this instant. */
const appNow = Date.UTC(2027, 0, 15, 12)
/** The most recent Monday 12:00 UTC before the app clock, inside the 180-day window. */
const baseMonday = Date.UTC(2027, 0, 11, 12)

async function fixture() {
    const database = (await openTestDatabase()).database
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'best-time-test-secret-with-at-least-32-characters',
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(3),
        publisherEncryptionKeyId: 'test',
    })
    const access = createAccessStore(database)
    const app = createApp({
        database,
        auth,
        publisher,
        access,
        manualStore: { now: () => appNow },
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
            name: 'Best-time member',
            email,
            password: 'best-time-fixture-password',
        })
        expect(response.status).toBe(200)
        return {
            cookie: response.headers.get('set-cookie')!.split(';')[0]!,
            id: ((await response.json()) as { user: { id: string } }).user.id,
        }
    }

    const owner = await signup('best-time-owner@postdot.local')
    const made = await request('/api/projects', owner.cookie, 'POST', { name: 'Best time' })
    expect(made.status).toBe(201)
    const { project } = (await made.json()) as { project: { id: string } }
    const manual = createManualStore(database, { now: () => appNow })
    const channel = (await manual.createChannel({
        projectId: project.id,
        subjectId: owner.id,
        name: 'Bluesky',
    }))!

    return {
        database,
        request,
        owner,
        projectId: project.id,
        channelId: channel.id,
        manual,
    }
}

/**
 * Seed `count` published publications on the channel, `index` weeks before the base
 * Monday, each at `hourUtc` UTC, with a measured likeCount observation.
 */
async function seedPublications(
    ctx: Awaited<ReturnType<typeof fixture>>,
    count: number,
    hourUtc: number,
    engagement: number
) {
    const { database, projectId, channelId, manual, owner } = ctx
    for (let index = 0; index < count; index++) {
        const post = (await manual.createPost({
            projectId,
            subjectId: owner.id,
            sourceContent: {
                body: { format: 'plain_text', text: `Post ${index} at ${hourUtc}` },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual' }],
        }))!
        const publicationId = post.publications[0]!.id
        const publishedAt = baseMonday - index * week - (12 - hourUtc) * hour
        await database.sql
            .statement(
                "update publications set state = 'published', published_at = ?1, published_by_actor_id = created_by_actor_id where id = ?2"
            )
            .run(publishedAt, publicationId)
        await database.sql
            .statement(
                `insert into provider_analytics_observations
                 (id, project_id, provider, subject_type, provider_subject_id, postdot_entity_type, postdot_entity_id,
                  metric_name, value, unit, aggregation, fetched_at, availability, freshness, provenance)
                 values (?1, ?2, 'bluesky', 'content', ?3, 'publication', ?4, 'likeCount', ?5, 'count',
                         'cumulative_snapshot', ?6, 'measured', 'fresh', 'test')`
            )
            .run(
                `obs-${publicationId}`,
                projectId,
                `at://did:plc:test/app.bsky.feed.post/${publicationId}`,
                publicationId,
                engagement,
                publishedAt + hour
            )
    }
}

test('GET best-time returns ranked slots with sample sizes', async () => {
    const ctx = await fixture()
    try {
        // 12 posts Monday 09:00 UTC at engagement 10, 12 posts Monday 18:00 UTC at 30.
        await seedPublications(ctx, 12, 9, 10)
        await seedPublications(ctx, 12, 18, 30)

        const response = await ctx.request(
            `/api/projects/${ctx.projectId}/channels/${ctx.channelId}/best-time`,
            ctx.owner.cookie
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            timeZone: string
            status: string
            sampleSize: number
            slots: { weekday: number; hour: number; score: number; sampleSize: number }[]
        }
        expect(body.status).toBe('ok')
        expect(body.sampleSize).toBe(24)
        expect(body.slots.length).toBeGreaterThanOrEqual(1)
        // The 18:00 slot (engagement 30) must outrank the 09:00 slot (engagement 10).
        expect(body.slots[0]!.hour).toBe(18)
        expect(body.slots[0]!.weekday).toBe(1)
        expect(body.slots[0]!.score).toBeGreaterThan(body.slots[1]?.score ?? 0)
        for (const slot of body.slots) {
            expect(slot.sampleSize).toBeGreaterThanOrEqual(3)
        }
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('GET best-time returns insufficient when too few posts have engagement', async () => {
    const ctx = await fixture()
    try {
        // Only 5 posts with engagement, below the minimum of 20.
        await seedPublications(ctx, 5, 9, 10)

        const response = await ctx.request(
            `/api/projects/${ctx.projectId}/channels/${ctx.channelId}/best-time`,
            ctx.owner.cookie
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            status: string
            sampleSize: number
            slots: unknown[]
        }
        expect(body.status).toBe('insufficient')
        expect(body.sampleSize).toBe(5)
        expect(body.slots).toEqual([])
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('GET best-time returns insufficient when no engagement data exists', async () => {
    const ctx = await fixture()
    try {
        // Publications exist but no analytics observations were collected.
        const { manual, projectId, channelId, owner, database } = ctx
        for (let index = 0; index < 25; index++) {
            const post = (await manual.createPost({
                projectId,
                subjectId: owner.id,
                sourceContent: {
                    body: { format: 'plain_text', text: `No engagement ${index}` },
                    media: [],
                },
                publications: [{ channelId, deliveryMode: 'manual' }],
            }))!
            const publicationId = post.publications[0]!.id
            await database.sql
                .statement(
                    "update publications set state = 'published', published_at = ?1, published_by_actor_id = created_by_actor_id where id = ?2"
                )
                .run(appNow - (index + 1) * day, publicationId)
        }

        const response = await ctx.request(
            `/api/projects/${ctx.projectId}/channels/${ctx.channelId}/best-time`,
            ctx.owner.cookie
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            status: string
            sampleSize: number
            slots: unknown[]
        }
        expect(body.status).toBe('insufficient')
        expect(body.sampleSize).toBe(0)
        expect(body.slots).toEqual([])
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('GET best-time returns 404 for an unknown channel', async () => {
    const ctx = await fixture()
    try {
        const response = await ctx.request(
            `/api/projects/${ctx.projectId}/channels/does-not-exist/best-time`,
            ctx.owner.cookie
        )
        expect(response.status).toBe(404)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('GET best-time returns 401 without authentication', async () => {
    const ctx = await fixture()
    try {
        const response = await ctx.request(
            `/api/projects/${ctx.projectId}/channels/${ctx.channelId}/best-time`,
            ''
        )
        expect(response.status).toBe(401)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})
