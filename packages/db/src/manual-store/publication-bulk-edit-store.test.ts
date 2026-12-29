import { describe, expect, it } from 'bun:test'

import type { DatabaseHandle } from '../client'
import { createManualStore } from '../manual-store'
import { createTaxonomyStore } from '../taxonomy-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '../testing'

const HOUR = 3_600_000
const DAY = 86_400_000

async function setup(timeZone = 'UTC') {
    const database = (await openTestDatabase()).database
    const now = Date.UTC(2026, 0, 5, 7, 0)
    let sequence = 0
    const store = createManualStore(database, {
        now: () => now,
        createId: () => `generated-${++sequence}`,
    })
    const taxonomy = createTaxonomyStore(database, {
        now: () => now,
        createId: () => `taxonomy-${++sequence}`,
    })
    const project = await store.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Bulk Project',
        subjectId: 'user-1',
        displayName: 'Operator',
        timeZone,
    })
    const projectId = project.project.id
    const makeChannel = async (name: string) =>
        (await store.createChannel({ projectId, subjectId: 'user-1', name }))!
    const channelA = await makeChannel('Channel A')
    const channelB = await makeChannel('Channel B')
    const createPostWith = async (
        title: string,
        publications: {
            channelId: string
            scheduledAt?: number | null
            planned?: boolean
        }[]
    ) => {
        const created = await store.createPost({
            projectId,
            subjectId: 'user-1',
            title,
            sourceContent: {
                body: { text: `Body of ${title}.`, format: 'plain_text' },
                media: [],
            },
            publications: publications.map(publication => ({
                ...publication,
                deliveryMode: 'manual' as const,
            })),
        })
        return created!
    }
    const tagIdsOf = async (publicationId: string, subjectId = 'user-1') =>
        ((await taxonomy.listPublicationTags({ projectId, publicationId, subjectId })) ?? []).map(
            tag => tag.id
        )
    const publicationsOfPost = async (postId: string) =>
        database.sql
            .statement<{
                readonly id: string
                readonly channelId: string
                readonly state: string
                readonly scheduledAt: number | null
            }>(
                `select id, channel_id as channelId, state, scheduled_at as scheduledAt
                 from publications where project_id = ?1 and post_id = ?2 and state <> 'cancelled'
                 order by created_at, id`
            )
            .all(projectId, postId)
    return {
        database,
        store,
        taxonomy,
        projectId,
        channelA,
        channelB,
        now,
        createPostWith,
        tagIdsOf,
        publicationsOfPost,
    }
}

describe('publication bulk edit', () => {
    it('applies tags, a channel add and a time shift atomically per post', async () => {
        const f = await setup()
        try {
            const tag = (await f.taxonomy.createTag({
                projectId: f.projectId,
                subjectId: 'user-1',
                name: 'Launch',
            }))!
            const at = f.now + 2 * DAY
            const created = await f.createPostWith('Campaign post', [
                { channelId: f.channelA.id, scheduledAt: at },
                { channelId: f.channelB.id, scheduledAt: at + 15 * 60_000 },
            ])
            const postId = created.post.id

            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [postId],
                addTagIds: [tag.id],
                shift: { amount: 1, unit: 'days' },
            })
            expect(result).toEqual({ appliedPostIds: [postId], refused: [] })

            const rows = await f.publicationsOfPost(postId)
            expect(rows.map(row => row.scheduledAt)).toEqual([at + DAY, at + DAY + 15 * 60_000])
            for (const row of rows) expect(await f.tagIdsOf(row.id)).toEqual([tag.id])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('adds a channel at the post time and removes a channel by cancelling it', async () => {
        const f = await setup()
        try {
            const at = f.now + DAY
            const created = await f.createPostWith('Two channel post', [
                { channelId: f.channelA.id, scheduledAt: at },
            ])
            const postId = created.post.id
            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [postId],
                addChannelIds: [f.channelB.id],
            })
            expect(result?.appliedPostIds).toEqual([postId])
            let rows = await f.publicationsOfPost(postId)
            expect(rows).toHaveLength(2)
            const added = rows.find(row => row.channelId === f.channelB.id)!
            expect(added.state).toBe('scheduled')
            expect(added.scheduledAt).toBe(at)

            const removed = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [postId],
                removeChannelIds: [f.channelB.id],
            })
            expect(removed?.appliedPostIds).toEqual([postId])
            rows = await f.publicationsOfPost(postId)
            expect(rows.map(row => row.channelId)).toEqual([f.channelA.id])

            // Removing the last channel would leave the post channel-less.
            const last = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [postId],
                removeChannelIds: [f.channelA.id],
            })
            expect(last).toEqual({
                appliedPostIds: [],
                refused: [{ postId, code: 'invalid_state' }],
            })
            rows = await f.publicationsOfPost(postId)
            expect(rows.map(row => row.channelId)).toEqual([f.channelA.id])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('removes a channel from drafts and planned posts in the same batch', async () => {
        const f = await setup()
        try {
            const channels = [f.channelA, f.channelB]
            const draft = await f.createPostWith(
                'Draft',
                channels.map(c => ({ channelId: c.id }))
            )
            const planned = await f.createPostWith(
                'Plan',
                channels.map(c => ({ channelId: c.id, planned: true, scheduledAt: f.now + DAY }))
            )
            const postIds = [draft.post.id, planned.post.id]
            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds,
                removeChannelIds: [f.channelB.id],
            })
            expect(result).toEqual({ appliedPostIds: postIds, refused: [] })
            expect(await f.publicationsOfPost(draft.post.id)).toMatchObject([
                { channelId: f.channelA.id, state: 'draft' },
            ])
            expect(await f.publicationsOfPost(planned.post.id)).toMatchObject([
                { channelId: f.channelA.id, state: 'planned', scheduledAt: f.now + DAY },
            ])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('refuses a published post whole, applies to the rest, and changes nothing on it', async () => {
        const f = await setup()
        try {
            const tag = (await f.taxonomy.createTag({
                projectId: f.projectId,
                subjectId: 'user-1',
                name: 'Launch',
            }))!
            const at = f.now + DAY
            const kept = await f.createPostWith('Kept post', [
                { channelId: f.channelA.id, scheduledAt: at },
            ])
            const published = await f.createPostWith('Published post', [
                { channelId: f.channelA.id, scheduledAt: at },
            ])
            const publishedRow = published.publications[0]!
            await f.store.publishManualPublication({
                projectId: f.projectId,
                publicationId: publishedRow.id,
                subjectId: 'user-1',
            })

            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [kept.post.id, published.post.id],
                addTagIds: [tag.id],
                shift: { amount: 1, unit: 'days' },
            })
            expect(result).toEqual({
                appliedPostIds: [kept.post.id],
                refused: [{ postId: published.post.id, code: 'published' }],
            })
            expect(await f.tagIdsOf(kept.publications[0]!.id)).toEqual([tag.id])
            // The published post took no part of the change: no tag, no shift.
            expect(await f.tagIdsOf(publishedRow.id)).toEqual([])
            const rows = await f.publicationsOfPost(published.post.id)
            expect(rows[0]!.scheduledAt).toBe(at)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('refuses a cadence-breaking shift without moving the post', async () => {
        const f = await setup()
        try {
            const actorId = (await f.database.sql
                .statement<{ readonly id: string }, [string]>(
                    'select id from actors where project_id = ?1 order by created_at, id limit 1'
                )
                .get(f.projectId))!.id
            await f.database.sql
                .statement(
                    `insert into channel_cadence (channel_id, revision, time_zone, daily_max, weekly_max, minimum_interval_ms, updated_by_actor_id, updated_at)
                     values (?1, 1, 'UTC', 1, null, null, ?2, ?3)`
                )
                .run(f.channelA.id, actorId, f.now)
            const at = f.now + DAY
            const moving = await f.createPostWith('Moving post', [
                { channelId: f.channelA.id, scheduledAt: at },
            ])
            await f.createPostWith('Already there', [
                { channelId: f.channelA.id, scheduledAt: at + DAY + HOUR },
            ])
            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [moving.post.id],
                shift: { amount: 1, unit: 'days' },
            })
            expect(result).toEqual({
                appliedPostIds: [],
                refused: [{ postId: moving.post.id, code: 'cadence_limit' }],
            })
            const rows = await f.publicationsOfPost(moving.post.id)
            expect(rows[0]!.scheduledAt).toBe(at)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('shifts days by civil time across a DST change, keeping wall time and spacing', async () => {
        const f = await setup('Europe/Paris')
        try {
            // Saturday 2026-03-28 09:00 in Paris; DST springs forward that night.
            const at = Date.UTC(2026, 2, 28, 8, 0)
            const created = await f.createPostWith('DST post', [
                { channelId: f.channelA.id, scheduledAt: at },
                { channelId: f.channelB.id, scheduledAt: at + 15 * 60_000 + 12_345 },
            ])
            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'user-1',
                postIds: [created.post.id],
                shift: { amount: 1, unit: 'days' },
            })
            expect(result?.appliedPostIds).toEqual([created.post.id])
            const rows = await f.publicationsOfPost(created.post.id)
            // 09:00 Paris on 2026-03-29 is 07:00 UTC: a 23-hour step, and the
            // spacing down to the millisecond is preserved.
            expect(rows.map(row => row.scheduledAt)).toEqual([
                Date.UTC(2026, 2, 29, 7, 0),
                Date.UTC(2026, 2, 29, 7, 15, 12, 345),
            ])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('refuses approval-required channel adds whole, before tags apply', async () => {
        const f = await setup()
        try {
            const database: DatabaseHandle = f.database
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified) values ('author-1', 'author-1', 'author-1@postdot.test', 1)`
                )
                .run()
            await database.sql
                .statement(
                    `insert into "project_user_grants" (id, project_id, user_id, role, can_approve, requires_approval)
                     values ('grant-author-1', ?1, 'author-1', 'editor', 0, 1)`
                )
                .run(f.projectId)
            await database.sql
                .statement(
                    `insert into "actors" (id, project_id, kind, subject_id, display_name)
                     values ('actor-author-1', ?1, 'human', 'author-1', 'author-1')`
                )
                .run(f.projectId)
            const tag = (await f.taxonomy.createTag({
                projectId: f.projectId,
                subjectId: 'author-1',
                name: 'Launch',
            }))!
            // The author may draft; scheduling is the owner's work here.
            const created = await f.store.createPost({
                projectId: f.projectId,
                subjectId: 'user-1',
                title: 'Scheduled post',
                sourceContent: {
                    body: { text: 'Body for the scheduled post.', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    {
                        channelId: f.channelA.id,
                        deliveryMode: 'manual',
                        scheduledAt: f.now + DAY,
                    },
                ],
            })
            const result = await f.store.bulkEditPublications({
                projectId: f.projectId,
                subjectId: 'author-1',
                postIds: [created!.post.id],
                addTagIds: [tag.id],
                addChannelIds: [f.channelB.id],
            })
            expect(result).toEqual({
                appliedPostIds: [],
                refused: [{ postId: created!.post.id, code: 'approval_required' }],
            })
            const rows = await f.publicationsOfPost(created!.post.id)
            expect(rows).toHaveLength(1)
            expect(await f.tagIdsOf(rows[0]!.id, 'author-1')).toEqual([])
        } finally {
            await closeTestDatabase(f.database)
        }
    })
})
