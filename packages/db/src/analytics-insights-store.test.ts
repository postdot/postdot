import { describe, expect, it } from 'bun:test'

import { createAccessStore } from './access-store'
import { createAnalyticsInsightsStore } from './analytics-insights-store'
import { createAnalyticsSettingsStore } from './analytics-settings-store'
import { createBestTimeStore } from './best-time-store'
import type { DatabaseHandle } from './client'
import { openTestDatabase, seedTestWorkspace, seedWorkspaceMember } from './testing'
import { createWeeklyDigestStore } from './weekly-digest-store'

const now = 1_800_000_000_000
const hour = 60 * 60 * 1000
const day = 24 * hour

interface Fixture {
    readonly workspaceId: string
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
}

/**
 * A workspace with one project, one attached channel and its member, written with the
 * smallest set of rows the reads join: a channel attachment of `migrated` origin needs no
 * workspace actor, so the fixture stays independent of the profile tooling.
 */
async function seedFixture(database: DatabaseHandle, suffix = 'analytics'): Promise<Fixture> {
    const workspaceId = await seedTestWorkspace(database, `workspace-${suffix}`)
    const projectId = `project-${suffix}`
    const channelId = `channel-${suffix}`
    const subjectId = `subject-${suffix}`
    await database.sql
        .statement(
            `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
             values (?1, ?2, 'Europe/Paris', ?3, ?4, ?4)`
        )
        .run(projectId, `Project ${suffix}`, workspaceId, now)
    await database.sql
        .statement(
            `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
             values (?1, ?2, 'human', ?3, ?4, ?5, ?5)`
        )
        .run(`actor-${suffix}`, projectId, subjectId, `Member ${suffix}`, now)
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?2, ?3, 1, ?4, ?4)`
        )
        .run(subjectId, `Member ${suffix}`, `member-${suffix}@postdot.local`, now)
    await database.sql
        .statement(
            `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
             values (?1, ?2, ?3, 'owner', ?4, ?4)`
        )
        .run(`grant-${suffix}`, projectId, subjectId, now)
    await database.sql
        .statement(
            `insert into channels (id, workspace_id, name, profile_version_id, state, created_at, updated_at)
             values (?1, ?2, ?3, 'profile-v1', 'active', ?4, ?4)`
        )
        .run(channelId, workspaceId, `Channel ${suffix}`, now)
    await database.sql
        .statement(
            `insert into project_channel_attachments (project_id, channel_id, workspace_id, state, origin, attached_at)
             values (?1, ?2, ?3, 'active', 'migrated', ?4)`
        )
        .run(projectId, channelId, workspaceId, now)
    return { workspaceId, projectId, channelId, subjectId }
}

async function seedChannel(
    database: DatabaseHandle,
    fixture: Fixture,
    channelId: string,
    name: string
): Promise<void> {
    await database.sql
        .statement(
            `insert into channels (id, workspace_id, name, profile_version_id, state, created_at, updated_at)
             values (?1, ?2, ?3, 'profile-v1', 'active', ?4, ?4)`
        )
        .run(channelId, fixture.workspaceId, name, now)
    await database.sql
        .statement(
            `insert into project_channel_attachments (project_id, channel_id, workspace_id, state, origin, attached_at)
             values (?1, ?2, ?3, 'active', 'migrated', ?4)`
        )
        .run(fixture.projectId, channelId, fixture.workspaceId, now)
}

async function seedPublication(
    database: DatabaseHandle,
    fixture: Fixture,
    input: {
        readonly id: string
        readonly publishedAt: number
        readonly title?: string
        readonly state?: 'published' | 'failed' | 'ambiguous'
        readonly channelId?: string
    }
) {
    const state = input.state ?? 'published'
    await database.sql
        .statement(
            `insert into posts (id, project_id, title, source_content, source_revision, created_by_actor_id)
             values (?1, ?2, ?5, ?3, 1, ?4)`
        )
        .run(
            `post-${input.id}`,
            fixture.projectId,
            JSON.stringify({
                body: { text: input.title ?? input.id, format: 'plain_text' },
                media: [],
            }),
            `actor-${fixture.projectId.replace('project-', '')}`,
            input.title ?? null
        )
    const actorId = `actor-${fixture.projectId.replace('project-', '')}`
    const published = state === 'published'
    await database.sql
        .statement(
            `insert into publications (id, project_id, post_id, channel_id, delivery_mode, review_state, state, published_at, published_by_actor_id, error_message, created_by_actor_id, state_changed_by_actor_id, updated_at)
             values (?1, ?2, ?3, ?4, 'manual', 'compatible', ?5, ?6, ?7, ?8, ?9, ?9, ?10)`
        )
        .run(
            input.id,
            fixture.projectId,
            `post-${input.id}`,
            input.channelId ?? fixture.channelId,
            state,
            published ? input.publishedAt : null,
            published ? actorId : null,
            published ? null : 'Delivery failed while the test ran',
            actorId,
            input.publishedAt
        )
}

async function seedObservation(
    database: DatabaseHandle,
    fixture: Fixture,
    input: {
        readonly publicationId: string
        readonly metricName: string
        readonly value: number | null
        readonly fetchedAt: number
        readonly availability?: 'measured' | 'not_reported'
    }
) {
    await database.sql
        .statement(
            `insert into provider_analytics_observations
                (id, project_id, provider, subject_type, provider_subject_id, provider_subject_label,
                 provider_content_revision_id, postdot_entity_type, postdot_entity_id, metric_name, value,
                 unit, aggregation, reporting_period_start, reporting_period_end, observed_at, fetched_at,
                 availability, freshness, provenance)
             values (?1, ?2, 'bluesky', 'content', ?3, null, null, 'publication', ?4, ?5, ?6,
                     'count', 'cumulative_snapshot', null, null, null, ?7, ?8, 'unknown', 'bluesky_api')`
        )
        .run(
            `observation-${crypto.randomUUID()}`,
            fixture.projectId,
            input.publicationId,
            input.publicationId,
            input.metricName,
            input.value,
            input.fetchedAt,
            input.availability ?? (input.value === null ? 'not_reported' : 'measured')
        )
}

describe('analytics insights store', () => {
    it('ranks the period by the shared signal and counts what was never measured', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            await seedPublication(database, fixture, {
                id: 'likes',
                publishedAt: now - 2 * day,
                title: 'Likes',
            })
            await seedPublication(database, fixture, {
                id: 'views',
                publishedAt: now - 3 * day,
                title: 'Views',
            })
            await seedPublication(database, fixture, { id: 'silent', publishedAt: now - day })
            await seedObservation(database, fixture, {
                publicationId: 'likes',
                metricName: 'like_count',
                value: 12,
                fetchedAt: now - day,
            })
            await seedObservation(database, fixture, {
                publicationId: 'views',
                metricName: 'impression_count',
                value: 9_000,
                fetchedAt: now - day,
            })

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.listTopPublications({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - 7 * day,
                to: now,
            })

            expect(result).not.toBeNull()
            expect(result!.publications.map(entry => entry.publicationId)).toEqual([
                'likes',
                'views',
            ])
            expect(result!.publications[0]!.signal).toMatchObject({ label: 'likes', value: 12 })
            expect(result!.publications[0]!.title).toBe('Likes')
            expect(result!.unmeasured).toBe(1)
            expect(result!.measured).toBe(2)
            expect(result!.lastCollectedAt).toBe(now - day)
        } finally {
            await close()
        }
    })

    it('lists the latest reading of each metric, and the posts nobody measured', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            await seedChannel(database, fixture, 'channel-other', 'Other')
            await seedPublication(database, fixture, { id: 'read', publishedAt: now - 2 * day })
            await seedPublication(database, fixture, { id: 'silent', publishedAt: now - 3 * day })
            await seedPublication(database, fixture, {
                id: 'elsewhere',
                publishedAt: now - 40 * day,
                channelId: 'channel-other',
            })
            await seedPublication(database, fixture, {
                id: 'failed',
                publishedAt: now - day,
                state: 'failed',
            })
            for (const [value, fetchedAt] of [
                [3, now - day],
                [8, now],
            ] as const)
                await seedObservation(database, fixture, {
                    publicationId: 'read',
                    metricName: 'likeCount',
                    value,
                    fetchedAt,
                })
            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const list = async (more: { from?: number; to?: number; channelId?: string } = {}) =>
                (
                    await store.listPerformanceReadings({
                        projectId: fixture.projectId,
                        subjectId: fixture.subjectId,
                        limit: 100,
                        ...more,
                    })
                )?.map(({ publicationId, provider, readings }) => [
                    publicationId,
                    provider,
                    readings.map(({ metricName, value }) => [metricName, value]),
                ])
            expect(await list()).toEqual([
                ['read', 'bluesky', [['likeCount', 8]]],
                ['silent', null, []],
                ['elsewhere', null, []],
            ])
            expect((await list({ from: now - 3 * day }))?.map(([id]) => id)).toEqual([
                'read',
                'silent',
            ])
            expect((await list({ to: now - 3 * day }))?.map(([id]) => id)).toEqual([
                'silent',
                'elsewhere',
            ])
            expect((await list({ channelId: 'channel-other' }))?.map(([id]) => id)).toEqual([
                'elsewhere',
            ])
            expect(await list({ channelId: 'unknown' })).toBeUndefined()
        } finally {
            await close()
        }
    })

    it('keeps the publications that carry every chosen tag', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            for (const id of ['news', 'sea'])
                await database.sql
                    .statement(
                        `insert into project_tags (id, project_id, name, normalized_name, created_at, updated_at)
                         values (?1, ?2, ?1, ?1, ?3, ?3)`
                    )
                    .run(id, fixture.projectId, now)
            for (const [id, tags] of [
                ['both', ['news', 'sea']],
                ['one', ['news']],
            ] as const) {
                await seedPublication(database, fixture, { id, publishedAt: now })
                for (const tag of tags)
                    await database.sql
                        .statement(
                            `insert into publication_tags (project_id, publication_id, tag_id, created_at)
                             values (?1, ?2, ?3, ?4)`
                        )
                        .run(fixture.projectId, id, tag, now)
            }
            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const withTags = async (tagIds: string[]) =>
                (await store.listPerformanceReadings({
                    projectId: fixture.projectId,
                    subjectId: fixture.subjectId,
                    limit: 100,
                    tagIds,
                }))!.map(({ publicationId }) => publicationId)
            expect(await withTags(['news'])).toEqual(['one', 'both'])
            expect(await withTags(['news', 'sea'])).toEqual(['both'])
        } finally {
            await close()
        }
    })

    it('hides a project from a subject without access and honours the channel filter', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            await seedPublication(database, fixture, { id: 'one', publishedAt: now - day })
            await seedObservation(database, fixture, {
                publicationId: 'one',
                metricName: 'like_count',
                value: 3,
                fetchedAt: now,
            })
            const store = createAnalyticsInsightsStore(database, { now: () => now })
            expect(
                await store.listTopPublications({
                    projectId: fixture.projectId,
                    subjectId: 'stranger',
                    from: now - day,
                    to: now,
                })
            ).toBeNull()
            expect(
                await store.listTopPublications({
                    projectId: fixture.projectId,
                    subjectId: fixture.subjectId,
                    from: now - day,
                    to: now,
                    channelId: 'another-channel',
                })
            ).toBeNull()
            const filtered = await store.listTopPublications({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - day,
                to: now,
                channelId: fixture.channelId,
            })
            expect(filtered?.publications).toHaveLength(1)
        } finally {
            await close()
        }
    })

    it('rolls a workspace up per project without leaking projects the caller cannot see', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'alpha')
            const other = await seedFixture(database, 'beta')
            await seedPublication(database, fixture, { id: 'alpha-post', publishedAt: now - day })
            await seedPublication(database, other, { id: 'beta-post', publishedAt: now - day })
            await seedObservation(database, fixture, {
                publicationId: 'alpha-post',
                metricName: 'like_count',
                value: 5,
                fetchedAt: now,
            })
            await seedObservation(database, fixture, {
                publicationId: 'alpha-post',
                metricName: 'reply_count',
                value: 2,
                fetchedAt: now,
            })
            await seedObservation(database, other, {
                publicationId: 'beta-post',
                metricName: 'like_count',
                value: 99,
                fetchedAt: now,
            })

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.getWorkspaceAnalytics({
                workspaceId: fixture.workspaceId,
                from: now - 7 * day,
                to: now,
                projectIds: [fixture.projectId],
            })

            expect(result.projects).toHaveLength(1)
            // Likes rank above comments, so the publication counts once, by its likes.
            expect(result.projects[0]!.interactions).toBe(5)
            expect(result.projects[0]!.measuredPublications).toBe(1)
            expect(result.totals.published).toBe(1)
            expect(result.lastCollectedAt).toBe(now)
        } finally {
            await close()
        }
    })

    it('counts a publish on a shared boundary only in the later reporting period', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            const boundary = now - day
            await seedPublication(database, fixture, { id: 'boundary', publishedAt: boundary })
            await seedObservation(database, fixture, {
                publicationId: 'boundary',
                metricName: 'like_count',
                value: 3,
                fetchedAt: now,
            })
            const store = createAnalyticsInsightsStore(database)
            const report = async (from: number, to: number) => {
                const input = {
                    projectId: fixture.projectId,
                    subjectId: fixture.subjectId,
                    from,
                    to,
                }
                const engagement = await store.getProjectEngagement({
                    ...input,
                    reachMetrics: [],
                    followerMetrics: [],
                })
                const top = await store.listTopPublications(input)
                const workspace = await store.getWorkspaceAnalytics({
                    workspaceId: fixture.workspaceId,
                    projectIds: [fixture.projectId],
                    from,
                    to,
                })
                return {
                    engagement: engagement?.interactionTotal,
                    ranked: top?.publications.length,
                    published: workspace.totals.published,
                    interactions: workspace.totals.interactions,
                }
            }
            expect(await report(boundary, now)).toEqual({
                engagement: 3,
                ranked: 1,
                published: 1,
                interactions: 3,
            })
            expect(await report(boundary - day, boundary)).toEqual({
                engagement: 0,
                ranked: 0,
                published: 0,
                interactions: 0,
            })
        } finally {
            await close()
        }
    })

    it('leaves trashed publications out of engagement, workspace totals and collection', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            await seedPublication(database, fixture, { id: 'hidden', publishedAt: now - day })
            for (const metricName of ['like_count', 'reach']) {
                await seedObservation(database, fixture, {
                    publicationId: 'hidden',
                    metricName,
                    value: 12,
                    fetchedAt: now,
                })
            }
            await database.sql
                .statement('update posts set deleted_at = ?1 where id = ?2')
                .run(now, 'post-hidden')

            const store = createAnalyticsInsightsStore(database)
            const range = { from: now - 7 * day, to: now }
            const engagement = await store.getProjectEngagement({
                ...range,
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                reachMetrics: ['reach'],
                followerMetrics: [],
            })
            const workspace = await store.getWorkspaceAnalytics({
                ...range,
                workspaceId: fixture.workspaceId,
                projectIds: [fixture.projectId],
            })
            const candidates = await store.listCollectionCandidates(range)
            expect({ engagement, workspace, candidates }).toMatchObject({
                engagement: {
                    measuredPublications: 0,
                    reachTotal: null,
                    readings: [],
                    lastCollectedAt: null,
                },
                workspace: {
                    totals: { published: 0, measuredPublications: 0 },
                    lastCollectedAt: null,
                },
                candidates: [],
            })
        } finally {
            await close()
        }
    })

    it('lists due work with the time each post was last read', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            await seedPublication(database, fixture, { id: 'recent', publishedAt: now - 2 * hour })
            await seedObservation(database, fixture, {
                publicationId: 'recent',
                metricName: 'like_count',
                value: 1,
                fetchedAt: now - hour,
            })
            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const candidates = await store.listCollectionCandidates({
                from: now - 30 * day,
                to: now,
            })
            const candidate = candidates.find(entry => entry.publicationId === 'recent')
            expect(candidate?.lastCollectedAt).toBe(now - hour)
            expect(candidate?.projectName).toBe('Project analytics')

            const projects = await store.listCollectionProjects()
            expect(projects).toContainEqual({
                projectId: fixture.projectId,
                projectName: 'Project analytics',
                subjectId: fixture.subjectId,
            })
        } finally {
            await close()
        }
    })

    it('admits a grant without an actor and refuses an actor whose grant was revoked', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'grants')
            await seedPublication(database, fixture, { id: 'one', publishedAt: now - day })
            await seedObservation(database, fixture, {
                publicationId: 'one',
                metricName: 'like_count',
                value: 3,
                fetchedAt: now,
            })
            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const range = { from: now - day, to: now }

            // Grant first, actor never created: the grant alone admits the read.
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values (?1, ?2, ?3, 1, ?4, ?4)`
                )
                .run('grant-only', 'Grant Only', 'grant-only@postdot.local', now)
            await database.sql
                .statement(
                    `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
                     values (?1, ?2, ?3, 'viewer', ?4, ?4)`
                )
                .run('grant-grant-only', fixture.projectId, 'grant-only', now)
            expect(
                await store.listTopPublications({
                    projectId: fixture.projectId,
                    subjectId: 'grant-only',
                    ...range,
                })
            ).not.toBeNull()

            // Revoke the fixture member's grant; the actor row stays behind and must
            // no longer admit anything.
            await database.sql
                .statement('delete from project_user_grants where user_id = ?1')
                .run(fixture.subjectId)
            expect(
                await store.listTopPublications({
                    projectId: fixture.projectId,
                    subjectId: fixture.subjectId,
                    ...range,
                })
            ).toBeNull()
            expect(
                await store.getProjectEngagement({
                    projectId: fixture.projectId,
                    subjectId: fixture.subjectId,
                    ...range,
                    reachMetrics: [],
                    followerMetrics: [],
                })
            ).toBeNull()
        } finally {
            await close()
        }
    })

    it('counts a not-reported latest reading as collected, for the newest fetch', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'collected')
            await seedPublication(database, fixture, { id: 'silent', publishedAt: now - day })
            await seedObservation(database, fixture, {
                publicationId: 'silent',
                metricName: 'like_count',
                value: null,
                fetchedAt: now - hour,
            })
            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.listTopPublications({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - 7 * day,
                to: now,
            })
            expect(result!.publications).toEqual([])
            expect(result!.unmeasured).toBe(1)
            expect(result!.lastCollectedAt).toBe(now - hour)
        } finally {
            await close()
        }
    })

    it('lets a newer not-reported reading supersede a measured one in the workspace roll-up, and keeps its collection time inside the window', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'superseded')
            await seedPublication(database, fixture, {
                id: 'in-window',
                publishedAt: now - 2 * day,
            })
            await seedObservation(database, fixture, {
                publicationId: 'in-window',
                metricName: 'like_count',
                value: 7,
                fetchedAt: now - 2 * day,
            })
            await seedObservation(database, fixture, {
                publicationId: 'in-window',
                metricName: 'like_count',
                value: null,
                fetchedAt: now - hour,
            })
            // Published before the window, collected just now: its fetch must not
            // become the window's lastCollectedAt.
            await seedPublication(database, fixture, {
                id: 'before-window',
                publishedAt: now - 30 * day,
            })
            await seedObservation(database, fixture, {
                publicationId: 'before-window',
                metricName: 'like_count',
                value: 9,
                fetchedAt: now,
            })

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.getWorkspaceAnalytics({
                workspaceId: fixture.workspaceId,
                from: now - 7 * day,
                to: now,
                projectIds: [fixture.projectId],
            })

            expect(result.projects).toHaveLength(1)
            expect(result.projects[0]!.published).toBe(1)
            expect(result.projects[0]!.interactions).toBe(0)
            expect(result.projects[0]!.measuredPublications).toBe(0)
            // The in-window not-reported fetch at now-hour is the last collection
            // inside the window; the older publication's fetch at now is outside it.
            expect(result.projects[0]!.lastCollectedAt).toBe(now - hour)
            expect(result.lastCollectedAt).toBe(now - hour)
        } finally {
            await close()
        }
    })
})

describe('analytics settings store', () => {
    it('seeds the ladder, saves it, and keeps only channel exceptions', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'settings')
            const settings = createAnalyticsSettingsStore(database, {
                now: () => now,
                initialEnabled: false,
            })
            const initial = await settings.read()
            expect(initial.enabled).toBe(false)
            expect(initial.stepsHours.length).toBeGreaterThan(1)

            const saved = await settings.write({ enabled: true, stepsHours: [24, 1, 1] })
            expect(saved.enabled).toBe(true)
            expect(saved.stepsHours).toEqual([1, 24])
            expect((await settings.read()).enabled).toBe(true)

            expect(await settings.isChannelEnabled(fixture.channelId)).toBe(true)
            const off = await settings.writeChannel({
                channelId: fixture.channelId,
                enabled: false,
            })
            expect(off.enabled).toBe(false)
            expect(await settings.isChannelEnabled(fixture.channelId)).toBe(false)
            expect(await settings.listChannels()).toHaveLength(1)

            await settings.writeChannel({ channelId: fixture.channelId, enabled: true })
            expect(await settings.listChannels()).toHaveLength(0)
            expect(await settings.isChannelEnabled(fixture.channelId)).toBe(true)
        } finally {
            await close()
        }
    })
})

describe('best-time matrix read', () => {
    it('states the insufficient sample and then scores cells with their own counts', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            const bestTime = createBestTimeStore(database, { now: () => now })
            const empty = await bestTime.getChannelBestTimeMatrix({
                projectId: fixture.projectId,
                channelId: fixture.channelId,
                subjectId: fixture.subjectId,
            })
            expect(empty?.matrix.status).toBe('insufficient')
            expect(empty?.matrix.sampleSize).toBe(0)

            // Twenty measured posts all at the same local hour: the gate opens.
            const published = now - 150 * day
            for (let index = 0; index < 30; index++) {
                const id = `matrix-${index}`
                await seedPublication(database, fixture, {
                    id,
                    publishedAt: published + index * 5 * day,
                })
                await seedObservation(database, fixture, {
                    publicationId: id,
                    metricName: 'like_count',
                    value: 10,
                    fetchedAt: now - day,
                })
            }

            const matrix = await bestTime.getChannelBestTimeMatrix({
                projectId: fixture.projectId,
                channelId: fixture.channelId,
                subjectId: fixture.subjectId,
                bucketHours: 1,
            })
            expect(matrix?.matrix.status).toBe('ok')
            expect(matrix?.matrix.sampleSize).toBe(30)
            expect(matrix?.matrix.cells.length).toBeGreaterThan(0)
            const cell = matrix!.matrix.cells[0]!
            expect(cell.sampleSize).toBeGreaterThanOrEqual(3)
            expect(matrix?.matrix.bestSlots.length).toBeGreaterThan(0)
        } finally {
            await close()
        }
    })
})

describe('weekly digest analytics', () => {
    it('ranks measured posts across more than one page of provider readings', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database)
            await createAccessStore(database).claimFirstAccount({ userId: fixture.subjectId })
            await seedWorkspaceMember(database, fixture.workspaceId, fixture.subjectId)
            await database.sql
                .statement("update channels set execution_mode = 'automatic' where id = ?1")
                .run(fixture.channelId)
            await database.sql
                .statement(
                    "insert into publishers (id, workspace_id, channel_id, kind) values ('publisher', ?1, ?2, 'bluesky')"
                )
                .run(fixture.workspaceId, fixture.channelId)
            for (let index = 1; index <= 26; index++) {
                const id = 'weekly-' + index
                await seedPublication(database, fixture, { id, publishedAt: now - index * hour })
                await seedObservation(database, fixture, {
                    publicationId: id,
                    metricName: 'likeCount',
                    value: index,
                    fetchedAt: now,
                })
            }
            await seedPublication(database, fixture, { id: 'hidden', publishedAt: now - day })
            await seedPublication(database, fixture, {
                id: 'failed',
                state: 'failed',
                publishedAt: now - hour,
            })
            await database.sql
                .statement(
                    "update posts set deleted_at = ?1 where id in ('post-hidden', 'post-failed')"
                )
                .run(now)
            const digest = createWeeklyDigestStore(database, {
                channelIds: ['email'],
                emailChannelId: 'email',
            })
            const snapshot = await digest.readSnapshot({
                projectId: fixture.projectId,
                userId: fixture.subjectId,
                at: now,
                timeZone: 'UTC',
            })
            expect(snapshot?.published.total).toBe(26)
            expect(snapshot?.waiting.failed).toBe(0)
            expect(snapshot?.topPosts.map(post => post.value)).toEqual([26, 25, 24])
        } finally {
            await close()
        }
    })
})

describe('project engagement', () => {
    it('counts each publication once by its strongest signal, split by channel and civil day', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'engagement')
            // Paris is one hour ahead in January: 23:30 UTC on the 14th is 00:30 on the 15th,
            // and 12:00 UTC on the 14th stays on the 14th.
            const lateEvening = Date.UTC(2026, 0, 14, 23, 30)
            const midday = Date.UTC(2026, 0, 14, 12, 0)
            await seedPublication(database, fixture, { id: 'both', publishedAt: lateEvening })
            await seedPublication(database, fixture, { id: 'views-only', publishedAt: midday })
            await seedPublication(database, fixture, {
                id: 'silent',
                publishedAt: Date.UTC(2026, 0, 13, 12, 0),
            })
            await seedObservation(database, fixture, {
                publicationId: 'both',
                metricName: 'like_count',
                value: 12,
                fetchedAt: now,
            })
            await seedObservation(database, fixture, {
                publicationId: 'both',
                metricName: 'impression_count',
                value: 9_000,
                fetchedAt: now,
            })
            await seedObservation(database, fixture, {
                publicationId: 'both',
                metricName: 'uniqueImpressionsCount',
                value: 800,
                fetchedAt: now,
            })
            await seedObservation(database, fixture, {
                publicationId: 'views-only',
                metricName: 'impression_count',
                value: 9_000,
                fetchedAt: now,
            })
            await database.sql
                .statement(
                    `insert into provider_analytics_observations
                        (id, project_id, provider, subject_type, provider_subject_id, provider_subject_label,
                         provider_content_revision_id, postdot_entity_type, postdot_entity_id, metric_name, value,
                         unit, aggregation, reporting_period_start, reporting_period_end, observed_at, fetched_at,
                         availability, freshness, provenance)
                     values (?1, ?2, 'bluesky', 'account', ?3, null, null, 'channel', ?3, 'followersCount', 640,
                             'count', 'cumulative_snapshot', null, null, null, ?4, 'measured', 'fresh', 'bluesky_api')`
                )
                .run(
                    `observation-${crypto.randomUUID()}`,
                    fixture.projectId,
                    fixture.channelId,
                    now - hour
                )

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.getProjectEngagement({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: Date.UTC(2026, 0, 1),
                to: Date.UTC(2026, 0, 31),
                reachMetrics: ['uniqueImpressionsCount'],
                followerMetrics: ['followersCount'],
            })

            expect(result).not.toBeNull()
            // Likes outrank views, so the post that reported both contributes 12, not 9 000.
            expect(result!.interactionTotal).toBe(9_012)
            expect(result!.measuredPublications).toBe(2)
            expect(result!.reachTotal).toBe(800)
            expect(result!.reachChannels).toBe(1)
            expect(result!.channels).toHaveLength(1)
            expect(result!.channels[0]).toMatchObject({
                channelId: fixture.channelId,
                interactions: 9_012,
                measuredPublications: 2,
                reach: 800,
                followers: 640,
            })
            expect(result!.readings).toEqual([
                { day: '2026-01-14', channelId: fixture.channelId, interactions: 9_000 },
                { day: '2026-01-15', channelId: fixture.channelId, interactions: 12 },
            ])
            expect(result!.timeZone).toBe('Europe/Paris')
        } finally {
            await close()
        }
    })

    it('reports no reach where no platform measured one, instead of zero', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'engagement-unmeasured')
            await seedPublication(database, fixture, { id: 'silent', publishedAt: now - day })

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.getProjectEngagement({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - 7 * day,
                to: now,
                reachMetrics: ['uniqueImpressionsCount'],
                followerMetrics: [],
            })

            expect(result!.measuredPublications).toBe(0)
            expect(result!.interactionTotal).toBe(0)
            expect(result!.reachTotal).toBeNull()
            expect(result!.reachChannels).toBe(0)
            expect(result!.readings).toEqual([])
            expect(result!.channels[0]!.reach).toBeNull()
            expect(result!.channels[0]!.followers).toBeNull()

            expect(
                await store.getProjectEngagement({
                    projectId: fixture.projectId,
                    subjectId: 'someone-else',
                    from: now - 7 * day,
                    to: now,
                    reachMetrics: [],
                    followerMetrics: [],
                })
            ).toBeNull()
        } finally {
            await close()
        }
    })

    it('reads one channel only when channelId is given, totals included', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'engagement-filter')
            const otherChannelId = 'channel-engagement-filter-other'
            await seedChannel(database, fixture, otherChannelId, 'Other channel')
            await seedPublication(database, fixture, { id: 'mine', publishedAt: now - day })
            await seedPublication(database, fixture, {
                id: 'theirs',
                publishedAt: now - day,
                channelId: otherChannelId,
            })
            await seedObservation(database, fixture, {
                publicationId: 'mine',
                metricName: 'like_count',
                value: 4,
                fetchedAt: now - hour,
            })
            await seedObservation(database, fixture, {
                publicationId: 'theirs',
                metricName: 'like_count',
                value: 40,
                fetchedAt: now - hour,
            })

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const filtered = await store.getProjectEngagement({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - 7 * day,
                to: now,
                channelId: otherChannelId,
                reachMetrics: [],
                followerMetrics: [],
            })
            expect(filtered).not.toBeNull()
            expect(filtered!.channels.map(channel => channel.channelId)).toEqual([otherChannelId])
            expect(filtered!.channels[0]).toMatchObject({
                interactions: 40,
                measuredPublications: 1,
            })
            expect(filtered!.interactionTotal).toBe(40)
            expect(filtered!.measuredPublications).toBe(1)
            expect(filtered!.readings.every(reading => reading.channelId === otherChannelId)).toBe(
                true
            )
            expect(filtered!.lastCollectedAt).toBe(now - hour)

            expect(
                await store.getProjectEngagement({
                    projectId: fixture.projectId,
                    subjectId: fixture.subjectId,
                    from: now - 7 * day,
                    to: now,
                    channelId: 'no-such-channel',
                    reachMetrics: [],
                    followerMetrics: [],
                })
            ).toBeNull()
        } finally {
            await close()
        }
    })

    it('keeps a detached channel inside the engagement totals', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'engagement-detached')
            const otherChannelId = 'channel-engagement-detached-other'
            await seedChannel(database, fixture, otherChannelId, 'Detached channel')
            await seedPublication(database, fixture, { id: 'attached', publishedAt: now - day })
            await seedPublication(database, fixture, {
                id: 'detached-post',
                publishedAt: now - day,
                channelId: otherChannelId,
            })
            await seedObservation(database, fixture, {
                publicationId: 'attached',
                metricName: 'like_count',
                value: 3,
                fetchedAt: now - hour,
            })
            await seedObservation(database, fixture, {
                publicationId: 'detached-post',
                metricName: 'like_count',
                value: 30,
                fetchedAt: now - hour,
            })
            // The channel leaves the project after publishing; its period readings
            // still belong to the project totals.
            await database.sql
                .statement(
                    `update project_channel_attachments
                     set state = 'detached', detached_at = ?1
                     where channel_id = ?2`
                )
                .run(now, otherChannelId)

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.getProjectEngagement({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - 7 * day,
                to: now,
                reachMetrics: [],
                followerMetrics: [],
            })
            expect(result).not.toBeNull()
            expect(result!.channels.map(channel => channel.channelId)).toContain(otherChannelId)
            expect(result!.interactionTotal).toBe(33)
            expect(result!.measuredPublications).toBe(2)
            expect(result!.channels.reduce((sum, channel) => sum + channel.interactions, 0)).toBe(
                result!.interactionTotal
            )
            expect(result!.readings.reduce((sum, reading) => sum + reading.interactions, 0)).toBe(
                result!.interactionTotal
            )
        } finally {
            await close()
        }
    })

    it('lets a newer not-reported reading supersede measured interactions, reach and followers', async () => {
        const { database, close } = await openTestDatabase()
        try {
            const fixture = await seedFixture(database, 'engagement-superseded')
            await seedPublication(database, fixture, { id: 'post', publishedAt: now - 2 * day })
            await seedObservation(database, fixture, {
                publicationId: 'post',
                metricName: 'like_count',
                value: 11,
                fetchedAt: now - 2 * day,
            })
            await seedObservation(database, fixture, {
                publicationId: 'post',
                metricName: 'like_count',
                value: null,
                fetchedAt: now - hour,
            })
            await seedObservation(database, fixture, {
                publicationId: 'post',
                metricName: 'uniqueImpressionsCount',
                value: 800,
                fetchedAt: now - 2 * day,
            })
            await seedObservation(database, fixture, {
                publicationId: 'post',
                metricName: 'uniqueImpressionsCount',
                value: null,
                fetchedAt: now - hour,
            })
            await database.sql
                .statement(
                    `insert into provider_analytics_observations
                        (id, project_id, provider, subject_type, provider_subject_id, provider_subject_label,
                         provider_content_revision_id, postdot_entity_type, postdot_entity_id, metric_name, value,
                         unit, aggregation, reporting_period_start, reporting_period_end, observed_at, fetched_at,
                         availability, freshness, provenance)
                     values (?1, ?2, 'bluesky', 'account', ?3, null, null, 'channel', ?3, 'followersCount', 640,
                             'count', 'cumulative_snapshot', null, null, null, ?4, 'measured', 'fresh', 'bluesky_api')`
                )
                .run(
                    `observation-${crypto.randomUUID()}`,
                    fixture.projectId,
                    fixture.channelId,
                    now - 2 * day
                )
            await database.sql
                .statement(
                    `insert into provider_analytics_observations
                        (id, project_id, provider, subject_type, provider_subject_id, provider_subject_label,
                         provider_content_revision_id, postdot_entity_type, postdot_entity_id, metric_name, value,
                         unit, aggregation, reporting_period_start, reporting_period_end, observed_at, fetched_at,
                         availability, freshness, provenance)
                     values (?1, ?2, 'bluesky', 'account', ?3, null, null, 'channel', ?3, 'followersCount', null,
                             'count', 'cumulative_snapshot', null, null, null, ?4, 'not_reported', 'fresh', 'bluesky_api')`
                )
                .run(
                    `observation-${crypto.randomUUID()}`,
                    fixture.projectId,
                    fixture.channelId,
                    now - hour
                )

            const store = createAnalyticsInsightsStore(database, { now: () => now })
            const result = await store.getProjectEngagement({
                projectId: fixture.projectId,
                subjectId: fixture.subjectId,
                from: now - 7 * day,
                to: now,
                reachMetrics: ['uniqueImpressionsCount'],
                followerMetrics: ['followersCount'],
            })
            expect(result).not.toBeNull()
            expect(result!.measuredPublications).toBe(0)
            expect(result!.interactionTotal).toBe(0)
            expect(result!.readings).toEqual([])
            expect(result!.reachTotal).toBeNull()
            expect(result!.channels[0]!.reach).toBeNull()
            expect(result!.channels[0]!.followers).toBeNull()
            // Both superseding readings were collected an hour ago.
            expect(result!.lastCollectedAt).toBe(now - hour)
        } finally {
            await close()
        }
    })
})
