import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const hour = 60 * 60 * 1000
const day = 24 * hour

async function fixture() {
    const database = (await openTestDatabase()).database
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'analytics-insights-test-secret-at-least-32ch',
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(5),
        publisherEncryptionKeyId: 'test',
    })
    const access = createAccessStore(database)
    const manual = createManualStore(database, { now: () => Date.now() })
    const app = createApp({
        database,
        auth,
        publisher,
        access,
        manualStore: { now: () => Date.now() },
    })

    async function request(path: string, init: RequestInit = {}) {
        return app.handle(
            new Request(origin + path, {
                ...init,
                headers: { origin, ...init.headers },
            })
        )
    }

    async function signup(email: string) {
        const response = await request('/api/auth/sign-up/email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                name: 'Insights member',
                email,
                password: 'insights-fixture-pw',
            }),
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        return {
            cookie: response.headers.get('set-cookie')!.split(';')[0]!,
            id: body.user.id,
        }
    }

    const owner = await signup('insights-owner@postdot.local')
    const ownerHeaders = { cookie: owner.cookie }

    async function createProject(name: string): Promise<string> {
        const response = await request('/api/projects', {
            method: 'POST',
            headers: { ...ownerHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ name }),
        })
        expect(response.status).toBe(201)
        const body = (await response.json()) as { project: { id: string } }
        return body.project.id
    }

    async function createChannel(projectId: string, name: string): Promise<string> {
        const channel = (await manual.createChannel({
            projectId,
            subjectId: owner.id,
            name,
        }))!
        expect(channel).not.toBeNull()
        return channel.id
    }

    /** One published post with one measured like_count observation. */
    async function seedMeasuredPost(
        projectId: string,
        channelId: string,
        publishedAt: number,
        likes: number
    ): Promise<void> {
        const post = (await manual.createPost({
            projectId,
            subjectId: owner.id,
            sourceContent: {
                body: { format: 'plain_text', text: `Post ${publishedAt} ${likes}` },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual' }],
        }))!
        const publicationId = post.publications[0]!.id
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
                 values (?1, ?2, 'bluesky', 'content', ?3, 'publication', ?4, 'like_count', ?5, 'count',
                         'cumulative_snapshot', ?6, 'measured', 'fresh', 'test')`
            )
            .run(
                `obs-${publicationId}`,
                projectId,
                `at://did:plc:test/app.bsky.feed.post/${publicationId}`,
                publicationId,
                likes,
                publishedAt + hour
            )
    }

    return {
        database,
        request,
        owner,
        ownerHeaders,
        createProject,
        createChannel,
        seedMeasuredPost,
    }
}

test('engagement honours channelId in the current window and in an explicit comparison window', async () => {
    const ctx = await fixture()
    try {
        const now = Date.now()
        const projectId = await ctx.createProject('Filterable')
        const channelA = await ctx.createChannel(projectId, 'Alpha')
        const channelB = await ctx.createChannel(projectId, 'Beta')
        await ctx.seedMeasuredPost(projectId, channelA, now - 2 * day, 10)
        await ctx.seedMeasuredPost(projectId, channelB, now - 2 * day, 20)
        await ctx.seedMeasuredPost(projectId, channelA, now - 20 * day, 1)
        await ctx.seedMeasuredPost(projectId, channelB, now - 20 * day, 2)
        const base = `/api/projects/${projectId}/analytics/engagement`

        const current = await ctx.request(`${base}?days=7&channelId=${channelB}`, {
            headers: ctx.ownerHeaders,
        })
        expect(current.status).toBe(200)
        const currentBody = (await current.json()) as {
            interactionTotal: number
            measuredPublications: number
            channels: { channelId: string; interactions: number }[]
            readings: { channelId: string }[]
        }
        expect(currentBody.channels.map(channel => channel.channelId)).toEqual([channelB])
        expect(currentBody.interactionTotal).toBe(20)
        expect(currentBody.measuredPublications).toBe(1)
        expect(currentBody.readings.every(reading => reading.channelId === channelB)).toBe(true)

        const previous = await ctx.request(
            `${base}?from=${now - 30 * day}&to=${now - 14 * day}&channelId=${channelB}`,
            { headers: ctx.ownerHeaders }
        )
        expect(previous.status).toBe(200)
        const previousBody = (await previous.json()) as {
            interactionTotal: number
            channels: { channelId: string }[]
        }
        expect(previousBody.channels.map(channel => channel.channelId)).toEqual([channelB])
        expect(previousBody.interactionTotal).toBe(2)

        const all = await ctx.request(`${base}?days=7`, { headers: ctx.ownerHeaders })
        expect(all.status).toBe(200)
        expect(((await all.json()) as { interactionTotal: number }).interactionTotal).toBe(30)

        const unknown = await ctx.request(`${base}?days=7&channelId=no-such-channel`, {
            headers: ctx.ownerHeaders,
        })
        expect(unknown.status).toBe(404)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('the insight periods follow the delivery rules instead of falling back silently', async () => {
    const ctx = await fixture()
    try {
        const now = Date.now()
        const projectId = await ctx.createProject('Periods')
        const base = `/api/projects/${projectId}/analytics/engagement`
        const invalid = [
            `?days=7&from=${now - day}`,
            `?from=${now}&to=${now - 1000}`,
            `?from=0&to=${now + day}`,
            `?from=0&to=${now - 400 * day}`,
        ]
        for (const suffix of invalid) {
            const response = await ctx.request(`${base}${suffix}`, { headers: ctx.ownerHeaders })
            expect(response.status).toBe(400)
            expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
                'invalid_time'
            )
        }

        const fromOnly = await ctx.request(`${base}?from=${now - 2 * day}`, {
            headers: ctx.ownerHeaders,
        })
        expect(fromOnly.status).toBe(200)
        const fromOnlyBody = (await fromOnly.json()) as { range: { from: number; to: number } }
        expect(fromOnlyBody.range.from).toBe(now - 2 * day)
        expect(fromOnlyBody.range.to).toBeGreaterThanOrEqual(fromOnlyBody.range.from)

        const toOnly = await ctx.request(`${base}?to=${now - 2 * day}`, {
            headers: ctx.ownerHeaders,
        })
        expect(toOnly.status).toBe(200)
        const toOnlyBody = (await toOnly.json()) as { range: { from: number; to: number } }
        expect(toOnlyBody.range.to).toBe(now - 2 * day)
        expect(toOnlyBody.range.from).toBe(now - 2 * day - 30 * day)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('a live grant admits without an actor, and a revoked grant refuses though the actor remains', async () => {
    const ctx = await fixture()
    try {
        const now = Date.now()
        const projectId = await ctx.createProject('Access')
        const channelId = await ctx.createChannel(projectId, 'Alpha')
        await ctx.seedMeasuredPost(projectId, channelId, now - day, 5)
        const base = `/api/projects/${projectId}/analytics/engagement?days=7`

        // A second member with a grant but no actor row yet reads through the
        // grant alone; once the actor exists, revoking the grant refuses the
        // read while the actor row is still there.
        const memberResponse = await ctx.request('/api/auth/sign-up/email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                name: 'Second member',
                email: 'insights-second@postdot.local',
                password: 'insights-fixture-pw',
            }),
        })
        expect(memberResponse.status).toBe(200)
        const member = (await memberResponse.json()) as { user: { id: string } }
        const memberCookie = memberResponse.headers.get('set-cookie')!.split(';')[0]!
        const workspace = (await ctx.database.sql
            .statement<{ workspaceId: string | null }, [string]>(
                'select workspace_id as workspaceId from projects where id = ?1'
            )
            .get(projectId))!
        await ctx.database.sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?2, 'member', 'enabled', ?3, ?3)
                 on conflict (user_id) do update set state = 'enabled', updated_at = excluded.updated_at`
            )
            .run(`membership-${member.user.id}`, member.user.id, now)
        await ctx.database.sql
            .statement(
                `insert into member (id, organization_id, user_id, role, created_at)
                 select ?1, organization_id, ?2, 'member', ?3 from workspaces where id = ?4
                 on conflict do nothing`
            )
            .run(`member-${member.user.id}`, member.user.id, now, workspace.workspaceId)
        await ctx.database.sql
            .statement(
                `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
                 values (?1, ?2, ?3, 'viewer', ?4, ?4)`
            )
            .run(`grant-${member.user.id}`, projectId, member.user.id, now)

        const admitted = await ctx.request(base, { headers: { cookie: memberCookie } })
        expect(admitted.status).toBe(200)

        await ctx.database.sql
            .statement(
                `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
                 values (?1, ?2, 'human', ?3, 'Second member', ?4, ?4)`
            )
            .run(`actor-${member.user.id}`, projectId, member.user.id, now)

        await ctx.database.sql
            .statement('delete from project_user_grants where project_id = ?1 and user_id = ?2')
            .run(projectId, member.user.id)
        const revoked = await ctx.request(base, { headers: { cookie: memberCookie } })
        expect(revoked.status).toBe(404)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('a project-limited API key pools only its own projects in the workspace roll-up', async () => {
    const ctx = await fixture()
    try {
        const now = Date.now()
        const firstId = await ctx.createProject('Scoped first')
        const secondId = await ctx.createProject('Scoped second')
        const first = (await ctx.database.sql
            .statement<{ workspaceId: string | null }, [string]>(
                'select workspace_id as workspaceId from projects where id = ?1'
            )
            .get(firstId))!
        await ctx.database.sql
            .statement('update projects set workspace_id = ?1 where id = ?2')
            .run(first.workspaceId, secondId)
        const firstChannel = await ctx.createChannel(firstId, 'First channel')
        const secondChannel = await ctx.createChannel(secondId, 'Second channel')
        await ctx.seedMeasuredPost(firstId, firstChannel, now - day, 5)
        await ctx.seedMeasuredPost(secondId, secondChannel, now - day, 7)

        const keyResponse = await ctx.request('/api/api-keys', {
            method: 'POST',
            headers: { ...ctx.ownerHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({
                name: 'Scoped reader',
                projectIds: [firstId],
                actionAccess: ['project:read'],
            }),
        })
        expect(keyResponse.status).toBe(201)
        const keyBody = (await keyResponse.json()) as { token: string }
        const keyHeaders = { authorization: `Bearer ${keyBody.token}` }
        const path = `/api/workspaces/${first.workspaceId}/analytics?days=7`

        const scoped = await ctx.request(path, { headers: keyHeaders })
        expect(scoped.status).toBe(200)
        const scopedBody = (await scoped.json()) as {
            projects: { projectId: string; interactions: number }[]
            totals: { interactions: number }
        }
        expect(scopedBody.projects.map(project => project.projectId)).toEqual([firstId])
        expect(scopedBody.totals.interactions).toBe(5)

        const ownerView = await ctx.request(path, { headers: ctx.ownerHeaders })
        expect(ownerView.status).toBe(200)
        const ownerBody = (await ownerView.json()) as {
            projects: { projectId: string }[]
            totals: { interactions: number }
        }
        expect(ownerBody.projects.map(project => project.projectId).sort()).toEqual(
            [firstId, secondId].sort()
        )
        expect(ownerBody.totals.interactions).toBe(12)

        const outOfScope = await ctx.request(
            `/api/projects/${secondId}/analytics/engagement?days=7`,
            { headers: keyHeaders }
        )
        expect(outOfScope.status).toBe(404)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('the performance export follows the selection and stays inside the project', async () => {
    const ctx = await fixture()
    try {
        const now = Date.now()
        const projectId = await ctx.createProject('Exported')
        const alpha = await ctx.createChannel(projectId, 'Alpha')
        const beta = await ctx.createChannel(projectId, 'Beta')
        await ctx.seedMeasuredPost(projectId, alpha, now - 2 * day, 10)
        await ctx.seedMeasuredPost(projectId, beta, now - 20 * day, 20)
        const path = `/api/projects/${projectId}/analytics/export.csv`
        const channelsIn = async (query: string) => {
            const response = await ctx.request(path + query, { headers: ctx.ownerHeaders })
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
            expect(response.headers.get('content-disposition')).toMatch(
                /^attachment; filename="postdot-performance-\d{4}-\d\d-\d\d\.csv"$/
            )
            const document = await response.text()
            return ['Alpha', 'Beta'].filter(name => document.includes(`,${name},bluesky,`))
        }
        expect(await channelsIn('')).toEqual(['Alpha', 'Beta'])
        expect(await channelsIn(`?channelId=${beta}`)).toEqual(['Beta'])
        expect(await channelsIn(`?from=${now - 7 * day}&to=${now}`)).toEqual(['Alpha'])

        const stranger = await ctx.request(path)
        expect(stranger.status).toBe(401)
        const elsewhere = await ctx.request('/api/projects/unknown/analytics/export.csv', {
            headers: ctx.ownerHeaders,
        })
        expect(elsewhere.status).toBe(404)
        const inverted = await ctx.request(`${path}?from=${now}&to=${now - day}`, {
            headers: ctx.ownerHeaders,
        })
        expect(inverted.status).toBeGreaterThanOrEqual(400)
        expect(inverted.status).toBeLessThan(500)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})
