import { describe, expect, it } from 'bun:test'

import { mapJournalEventToWebhookEvent } from '@postdot/core'

import { createAnalyticsStore } from '../analytics-store'
import { createManualStore } from '../manual-store'
import { createProviderAnalyticsStore } from '../provider-analytics-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const now = 1_800_000_000_000
const dayMs = 24 * 60 * 60 * 1000
const sourceContent = (text: string) => ({
    body: { text, format: 'plain_text' as const },
    media: [],
})

type Database = Awaited<ReturnType<typeof openTestDatabase>>['database']

async function seedPost(database: Database, clock = { value: now }) {
    const store = createManualStore(database, { now: () => clock.value })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Launch communications',
        subjectId: 'user-1',
        displayName: 'Riley Chen',
    })
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?2, ?3, 1, ?4, ?4) on conflict do nothing`
        )
        .run('user-1', 'Riley Chen', 'user-1@postdot.local', now)
    await database.sql
        .statement(
            `insert into project_user_grants (id, project_id, user_id, role, created_at, updated_at)
             values (?1, ?2, ?3, 'owner', ?4, ?4)`
        )
        .run(`grant-${project.project.id}-user-1`, project.project.id, 'user-1', now)
    const projectId = project.project.id
    const channels = []
    for (const name of ['Product announcements', 'Community newsletter', 'Field notes']) {
        const channel = await store.createChannel({ projectId, subjectId: 'user-1', name })
        if (channel === null) throw new Error('Channel was not created')
        channels.push(channel)
    }
    const created = await store.createPost({
        projectId,
        subjectId: 'user-1',
        title: 'Autumn release',
        sourceContent: sourceContent('The autumn release opens on Monday.'),
        publications: channels.map((channel, index) => ({
            channelId: channel.id,
            targetContent: { body: `Version for ${channel.name}`, media: [] },
            deliveryMode: 'manual' as const,
            // The last channel stays an unscheduled draft.
            ...(index < 2 ? { scheduledAt: now + (index + 1) * 3_600_000 } : {}),
        })),
    })
    if (created === null) throw new Error('Post was not created')
    return { store, projectId, post: created.post, publications: created.publications }
}

async function setState(
    database: Database,
    projectId: string,
    publicationId: string,
    state: 'published' | 'publishing' | 'ambiguous'
) {
    const actor = await database.sql
        .statement<{ id: string }, [string]>(
            "select id from actors where project_id = ?1 and kind = 'human' limit 1"
        )
        .get(projectId)
    await database.sql
        .statement<
            void,
            [string, number | null, string | null, string | null, string | null, string]
        >(
            `update publications
             set state = ?1,
                 published_at = ?2,
                 published_by_actor_id = ?3,
                 external_url = ?4,
                 error_message = ?5
             where id = ?6`
        )
        .run(
            state,
            state === 'published' ? now : null,
            state === 'published' ? actor!.id : null,
            state === 'published' ? 'https://social.example/posts/1' : null,
            state === 'ambiguous' ? 'The provider did not answer' : null,
            publicationId
        )
}

describe('post trash', () => {
    it('moves a post to the trash, cancelling scheduled channels, and restores it as it was', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)

            const deleted = await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'editor',
            })
            if (deleted.kind !== 'deleted') throw new Error(`Unexpected ${deleted.kind}`)
            expect(deleted.post).toMatchObject({
                id: post.id,
                title: 'Autumn release',
                deletedAt: now,
                deletedBy: { displayName: 'Riley Chen' },
            })
            expect(deleted.post.publications.map(publication => publication.state).sort()).toEqual([
                'cancelled',
                'cancelled',
                'draft',
            ])

            // Gone from every reader of the project's posts.
            expect(
                (await store.listPublicationSummaries(projectId, 'user-1'))?.filter(
                    summary => summary.postId === post.id
                )
            ).toEqual([])
            const page = await store.listPublicationSummaryPage(projectId, 'user-1', {})
            expect(page?.summary?.total).toBe(0)
            expect(await store.search([projectId], 'autumn')).toEqual([])
            expect(await store.isPostInTrash(projectId, post.id)).toBe(true)
            expect(await store.isPublicationInTrash(projectId, publications[0]!.id)).toBe(true)

            const trash = await store.listTrashedPosts(projectId, 'user-1')
            expect(trash?.map(item => item.id)).toEqual([post.id])

            expect(
                await store.deletePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'owner',
                })
            ).toEqual({ kind: 'in_trash' })

            expect(
                await store.restorePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'editor',
                })
            ).toEqual({ kind: 'restored' })
            expect(await store.isPostInTrash(projectId, post.id)).toBe(false)
            const restored = (await store.listPublicationSummaries(projectId, 'user-1'))?.filter(
                summary => summary.postId === post.id
            )
            // Nothing is rescheduled: cancelled channels stay cancelled.
            expect(restored?.map(summary => summary.state).sort()).toEqual([
                'cancelled',
                'cancelled',
                'draft',
            ])
            expect(await store.listTrashedPosts(projectId, 'user-1')).toEqual([])

            const events = (await store.listAuditEvents(projectId, 'user-1')) ?? []
            const actions = events.map(event => event.action)
            expect(actions.filter(action => action === 'publication.cancelled')).toHaveLength(2)
            expect(actions).toContain('post.deleted')
            expect(actions).toContain('post.restored')
            const deletion = events.find(event => event.action === 'post.deleted')!
            expect(
                mapJournalEventToWebhookEvent({
                    id: deletion.id,
                    projectId,
                    action: deletion.action,
                    entityType: deletion.entityType,
                    entityId: deletion.entityId,
                    metadataJson: deletion.metadataJson,
                    createdAt: deletion.createdAt,
                })
            ).toMatchObject({ type: 'post.deleted', data: { postId: post.id } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses while a channel is being sent or waits for an answer', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            await setState(database, projectId, publications[0]!.id, 'publishing')
            expect(
                await store.deletePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'owner',
                })
            ).toEqual({ kind: 'sending', publicationIds: [publications[0]!.id] })

            await setState(database, projectId, publications[0]!.id, 'ambiguous')
            expect(
                await store.deletePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'owner',
                })
            ).toEqual({ kind: 'needs_answer', publicationIds: [publications[0]!.id] })
            expect(await store.isPostInTrash(projectId, post.id)).toBe(false)
            // Nothing was cancelled by a refused deletion.
            const states = (await store.listPublicationSummaries(projectId, 'user-1'))?.map(
                summary => summary.state
            )
            expect(states).toContain('scheduled')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lets editors remove published posts only under the project policy', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const publishedId = publications[0]!.id
            await setState(database, projectId, publishedId, 'published')

            expect(
                await store.deletePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'editor',
                })
            ).toEqual({ kind: 'published_forbidden', publicationIds: [publishedId] })
            expect(await store.getProjectPostPolicy(projectId)).toEqual({
                editorsCanRemovePublishedPosts: false,
                latePostLimitMinutes: 360,
            })

            expect(
                await store.updateProjectPostPolicy({
                    projectId,
                    subjectId: 'user-1',
                    editorsCanRemovePublishedPosts: true,
                })
            ).toEqual({ editorsCanRemovePublishedPosts: true, latePostLimitMinutes: 360 })
            expect(
                await store.deletePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'editor',
                    expectedPublishedPublicationIds: [],
                })
            ).toEqual({ kind: 'published_changed', publicationIds: [publishedId] })
            const deleted = await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'editor',
                expectedPublishedPublicationIds: [publishedId],
            })
            expect(deleted.kind).toBe('deleted')

            await store.updateProjectPostPolicy({
                projectId,
                subjectId: 'user-1',
                editorsCanRemovePublishedPosts: false,
            })
            expect(
                await store.restorePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'editor',
                })
            ).toEqual({ kind: 'published_forbidden', publicationIds: [publishedId] })
            expect(
                await store.restorePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'owner',
                })
            ).toEqual({ kind: 'restored' })

            const policyEvents = (await store.listAuditEvents(projectId, 'user-1'))?.filter(
                event => event.action === 'project.policy.updated'
            )
            expect(policyEvents?.map(event => JSON.parse(event.metadataJson ?? '{}'))).toEqual([
                { setting: 'editors_remove_published_posts', from: true, to: false },
                { setting: 'editors_remove_published_posts', from: false, to: true },
            ])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('purges a post forever and keeps its delivery facts attributed to the channel', async () => {
        const database = (await openTestDatabase()).database
        try {
            const clock = { value: now }
            const { store, projectId, post, publications } = await seedPost(database, clock)
            await setState(database, projectId, publications[0]!.id, 'published')
            await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'owner',
            })

            // Not expired yet.
            expect(await store.purgeExpiredPosts({ deletedBefore: now - 1 })).toBe(0)
            clock.value = now + 31 * dayMs
            expect(await store.purgeExpiredPosts({ deletedBefore: clock.value - 30 * dayMs })).toBe(
                1
            )
            expect(await store.isPostInTrash(projectId, post.id)).toBe(false)
            expect(await store.listTrashedPosts(projectId, 'user-1')).toEqual([])
            const remaining = await database.sql
                .statement<{ count: number }, [string]>(
                    'select count(*) as count from publications where post_id = ?1'
                )
                .get(post.id)
            expect(remaining?.count).toBe(0)

            const events = (await store.listAuditEvents(projectId, 'user-1')) ?? []
            const purged = events.find(event => event.action === 'post.purged')
            expect(JSON.parse(purged?.metadataJson ?? '{}')).toMatchObject({
                automatic: true,
                publicationCount: 3,
            })
            expect(events.filter(event => event.action === 'publication.purged')).toHaveLength(3)
            expect(
                mapJournalEventToWebhookEvent({
                    id: purged!.id,
                    projectId,
                    action: purged!.action,
                    entityType: purged!.entityType,
                    entityId: purged!.entityId,
                    createdAt: purged!.createdAt,
                })
            ).toBeNull()

            // A cancellation fact of a purged channel stays attributed to its channel.
            const analytics = await createAnalyticsStore(database, {
                now: () => clock.value,
            }).getProjectAnalytics({
                projectId,
                subjectId: 'user-1',
                from: now - dayMs,
                to: clock.value,
            })
            expect(analytics?.coverage.dataQuality.missingHistoricalDimensions).toBe(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('deletes a post forever on request only once it is in the trash', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post } = await seedPost(database)
            expect(
                await store.purgePost({ projectId, postId: post.id, subjectId: 'user-1' })
            ).toEqual({ kind: 'not_found' })
            await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'editor',
            })
            expect(
                await store.purgePost({ projectId, postId: post.id, subjectId: 'user-1' })
            ).toEqual({ kind: 'purged' })
            expect(
                (await store.listAuditEvents(projectId, 'user-1'))?.find(
                    event => event.action === 'post.purged'
                )?.metadataJson ?? '{}'
            ).toContain('"automatic":false')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('excludes pending approval requests of trashed posts and purges dependent rows cleanly', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const draftPub = publications[2]!
            const submitted = await store.submitPublicationForApproval({
                projectId,
                publicationId: draftPub.id,
                subjectId: 'user-1',
                expectedDraftRevision: 1,
                proposedScheduledAt: now + 7_200_000,
            })
            expect(submitted?.state).toBe('pending')

            const providerAnalytics = createProviderAnalyticsStore(database)
            await providerAnalytics.recordObservations({
                projectId,
                subjectId: 'user-1',
                observations: [
                    {
                        projectId,
                        provider: 'bluesky',
                        subjectType: 'content',
                        providerSubjectId: 'at://did:example:1/app.bsky.feed.post/1',
                        providerSubjectLabel: null,
                        providerContentRevisionId: null,
                        postdotEntityType: 'publication',
                        postdotEntityId: publications[0]!.id,
                        metricName: 'likes',
                        value: 12,
                        unit: 'count',
                        aggregation: 'total',
                        reportingPeriodStart: null,
                        reportingPeriodEnd: null,
                        observedAt: null,
                        availability: 'measured',
                        freshness: 'fresh',
                        provenance: 'provider_api',
                        fetchedAt: now,
                    },
                ],
            })

            const latest = async () =>
                (
                    await providerAnalytics.listLatestContentObservations({
                        projectId,
                        subjectId: 'user-1',
                        provider: 'bluesky',
                        publicationIds: [publications[0]!.id],
                    })
                )?.observations

            // Before trashing, both the pending approval request and the observation are visible.
            expect(
                await store.listPendingPublicationApprovalRequests(projectId, 'user-1', {
                    throughAgent: false,
                })
            ).toHaveLength(1)
            expect(
                (
                    await providerAnalytics.listObservations({
                        projectId,
                        subjectId: 'user-1',
                        provider: 'bluesky',
                    })
                )?.observations
            ).toHaveLength(1)

            await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'owner',
            })

            // While in the trash, pending approvals and provider observations are excluded.
            expect(
                await store.listPendingPublicationApprovalRequests(projectId, 'user-1', {
                    throughAgent: false,
                })
            ).toEqual([])
            expect(
                (
                    await providerAnalytics.listObservations({
                        projectId,
                        subjectId: 'user-1',
                        provider: 'bluesky',
                    })
                )?.observations
            ).toEqual([])

            expect(await latest()).toEqual([])

            // Restoring brings them back.
            expect(
                await store.restorePost({
                    projectId,
                    postId: post.id,
                    subjectId: 'user-1',
                    actorRole: 'owner',
                })
            ).toEqual({ kind: 'restored' })
            expect(
                await store.listPendingPublicationApprovalRequests(projectId, 'user-1', {
                    throughAgent: false,
                })
            ).toHaveLength(1)
            expect(
                (
                    await providerAnalytics.listObservations({
                        projectId,
                        subjectId: 'user-1',
                        provider: 'bluesky',
                    })
                )?.observations
            ).toHaveLength(1)

            expect(await latest()).toHaveLength(1)

            // Purging removes the post, approval request (ON DELETE RESTRICT target_revision), and
            // polymorphic provider analytics observations without orphans.
            await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'owner',
            })
            expect(
                await store.purgePost({ projectId, postId: post.id, subjectId: 'user-1' })
            ).toEqual({ kind: 'purged' })
            const remainingObservations = await database.sql
                .statement<{ count: number }, [string]>(
                    'select count(*) as count from provider_analytics_observations where project_id = ?1'
                )
                .get(projectId)
            expect(remainingObservations?.count).toBe(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lets a workspace manager without a direct project actor update the project policy', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId } = await seedPost(database)
            const updated = await store.updateProjectPostPolicy({
                projectId,
                subjectId: 'workspace-admin-without-grant',
                editorsCanRemovePublishedPosts: true,
            })
            expect(updated).toEqual({
                editorsCanRemovePublishedPosts: true,
                latePostLimitMinutes: 360,
            })
            const events = (await store.listAuditEvents(projectId, 'user-1')) ?? []
            const policyEvent = events.find(event => event.action === 'project.policy.updated')
            expect(JSON.parse(policyEvent?.metadataJson ?? '{}')).toMatchObject({
                setting: 'editors_remove_published_posts',
                from: false,
                to: true,
                actorSubjectId: 'workspace-admin-without-grant',
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lists every publication of a post directly and hides trashed posts', async () => {
        const database = (await openTestDatabase()).database
        try {
            const { store, projectId, post, publications } = await seedPost(database)
            const summaries = await store.listPostPublicationSummaries(projectId, post.id, 'user-1')
            expect(summaries).toHaveLength(publications.length)
            expect(summaries?.every(item => item.replaced === false)).toBe(true)

            await store.deletePost({
                projectId,
                postId: post.id,
                subjectId: 'user-1',
                actorRole: 'owner',
            })
            expect(await store.listPostPublicationSummaries(projectId, post.id, 'user-1')).toEqual(
                []
            )
        } finally {
            await closeTestDatabase(database)
        }
    })
})
