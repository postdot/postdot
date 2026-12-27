import {
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    transitionPublication,
    type Publication,
    type PublicationState,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'
import { createResumableUploadCheckpointReader } from '../resumable-upload-checkpoints'
import { parseSourceContent } from './content-codec'
import { summarizeSourceExcerpt, toActor, toPublication } from './mappers'
import type { ActorRow, PublicationRow } from './rows'
import { publicationColumns } from './sql-fragments'

/**
 * Deleting a post moves it to a trash (ADR-107). The post keeps its row, its publications and
 * their history until the retention period ends or a project owner deletes it forever; only then
 * do the existing cascades remove them. The journal keeps who deleted, restored and purged what.
 */

export type PostTrashActorRole = 'owner' | 'editor'

export interface DeletePostInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    readonly actorRole: PostTrashActorRole
    /** The published channels the confirmation named; a different set refuses the deletion. */
    readonly expectedPublishedPublicationIds?: readonly string[]
}

export type DeletePostResult =
    | { readonly kind: 'deleted'; readonly post: TrashedPost }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'in_trash' }
    | { readonly kind: 'sending'; readonly publicationIds: readonly string[] }
    | { readonly kind: 'needs_answer'; readonly publicationIds: readonly string[] }
    | { readonly kind: 'published_forbidden'; readonly publicationIds: readonly string[] }
    | { readonly kind: 'published_changed'; readonly publicationIds: readonly string[] }

export interface RestorePostInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    readonly actorRole: PostTrashActorRole
}

export type RestorePostResult =
    | { readonly kind: 'restored' }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'published_forbidden'; readonly publicationIds: readonly string[] }

export interface PurgePostInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
}

export type PurgePostResult = { readonly kind: 'purged' } | { readonly kind: 'not_found' }

export interface TrashedPostPublication {
    readonly id: string
    readonly channelId: string
    readonly channelName: string
    readonly state: PublicationState
    readonly deliveryMode: Publication['deliveryMode']
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalUrl: string | null
}

export interface TrashedPost {
    readonly id: string
    readonly projectId: string
    readonly title: string | null
    readonly sourceExcerpt: string | null
    readonly createdAt: number
    readonly deletedAt: number
    readonly deletedBy: { readonly id: string; readonly displayName: string } | null
    readonly publications: readonly TrashedPostPublication[]
}

export interface ProjectPostPolicy {
    readonly editorsCanRemovePublishedPosts: boolean
    /** Minutes after its time during which a post still leaves; null when it always leaves. */
    readonly latePostLimitMinutes: number | null
}

export interface UpdateProjectPostPolicyInput {
    readonly projectId: string
    readonly subjectId: string
    /** What is left out stays as it is. */
    readonly editorsCanRemovePublishedPosts?: boolean
    readonly latePostLimitMinutes?: number | null
}

interface ActiveJobRow {
    readonly id: string
    readonly state: 'pending' | 'running'
    readonly runAt: number
    readonly attempts: number
}

interface AuditEventInsert {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface PostTrashStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadActiveJob: (
        projectId: string,
        publicationId: string
    ) => Promise<ActiveJobRow | null>
    readonly loadProvider: (projectId: string, channelId: string) => Promise<string | null>
    readonly cancelPendingJob: (
        projectId: string,
        jobId: string,
        completedAt: number
    ) => Promise<boolean>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

interface PostStateRow {
    readonly id: string
    readonly deletedAt: number | null
}

interface TrashedPostRow {
    readonly id: string
    readonly projectId: string
    readonly title: string | null
    readonly sourceContentJson: string
    readonly createdAt: number
    readonly deletedAt: number
    readonly deletedByActorId: string | null
    readonly deletedByDisplayName: string | null
}

interface TrashedPublicationRow {
    readonly id: string
    readonly postId: string
    readonly channelId: string
    readonly channelName: string
    readonly state: PublicationState
    readonly deliveryMode: Publication['deliveryMode']
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalUrl: string | null
}

/** States a deletion cancels first, as Cancel all does, so nothing is sent afterwards. */
const cancelledOnDelete = new Set<PublicationState>(['planned', 'scheduled', 'ready'])

export function createPostTrashStore(database: DatabaseHandle, options: PostTrashStoreOptions) {
    const sql = database.sql

    const loadPostStateStatement = sql.statement<
        PostStateRow,
        [projectId: string, postId: string]
    >(`
        select id, deleted_at as deletedAt
        from posts
        where project_id = ?1
          and id = ?2
    `)
    const loadPublicationPostStateStatement = sql.statement<
        { readonly deletedAt: number | null },
        [projectId: string, publicationId: string]
    >(`
        select posts.deleted_at as deletedAt
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        where publications.project_id = ?1
          and publications.id = ?2
    `)
    const listPostPublicationsStatement = sql.statement<
        PublicationRow,
        [projectId: string, postId: string]
    >(`
        select ${publicationColumns}
        from publications
        where project_id = ?1
          and post_id = ?2
        order by created_at, id
    `)
    const activePlatformChanges = sql.statement<
        { publicationId: string },
        [string, string, number]
    >(`
        select publications.id as "publicationId"
        from publications
        join publication_remote_edits edits on edits.claim_token = publications.remote_edit_claim_token
        where publications.project_id = ?1 and publications.post_id = ?2
          and edits.finished_at is null and edits.lease_expires_at > ?3
        union all
        select publications.id as "publicationId"
        from publications
        join publication_remote_pins pins on pins.claim_token = publications.remote_pin_claim_token
        where publications.project_id = ?1 and publications.post_id = ?2
          and pins.finished_at is null and pins.lease_expires_at > ?3
        union all
        select publications.id as "publicationId"
        from publications
        join publication_comment_replies comments
          on comments.project_id = publications.project_id and comments.publication_id = publications.id
        where publications.project_id = ?1 and publications.post_id = ?2
          and comments.state = 'running' and comments.lease_expires_at > ?3
        union all
        select publications.id as "publicationId"
        from publications
        join publication_first_comments comments
          on comments.project_id = publications.project_id and comments.publication_id = publications.id
        where publications.project_id = ?1 and publications.post_id = ?2
          and comments.state = 'running' and comments.lease_expires_at > ?3
    `)
    // A resumable upload waits between transfers and while the platform processes the
    // upload; its session or receipt must stay with the post until the job settles.
    const resumableUploadCheckpoints = createResumableUploadCheckpointReader(database)
    const cancelPublicationStatement = sql.statement<
        { changes: number },
        [
            stateChangedByActorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(`
        update publications
        set state = 'cancelled',
            error_message = null,
            state_changed_by_actor_id = ?1,
            updated_at = ?2
        where project_id = ?3
          and id = ?4
          and state in ('planned', 'scheduled', 'ready')
          and updated_at = ?5
    `)
    const markDeletedStatement = sql.statement<
        { changes: number },
        [deletedAt: number, actorId: string, projectId: string, postId: string]
    >(`
        update posts
        set deleted_at = ?1,
            deleted_by_actor_id = ?2
        where project_id = ?3
          and id = ?4
          and deleted_at is null
    `)
    const markRestoredStatement = sql.statement<
        { changes: number },
        [projectId: string, postId: string]
    >(`
        update posts
        set deleted_at = null,
            deleted_by_actor_id = null
        where project_id = ?1
          and id = ?2
          and deleted_at is not null
    `)
    const purgeExecutionRevisionMediaStatement = sql.statement<
        void,
        [projectId: string, postId: string]
    >(`
        delete from publication_execution_revision_media
        where project_id = ?1
          and execution_revision_id in (
              select er.id
              from publication_execution_revisions as er
              inner join publications as p
                  on p.project_id = er.project_id
                 and p.id = er.publication_id
              where er.project_id = ?1
                and p.post_id = ?2
          )
    `)
    const purgeExecutionRevisionsStatement = sql.statement<
        void,
        [projectId: string, postId: string]
    >(`
        delete from publication_execution_revisions
        where project_id = ?1
          and publication_id in (
              select id from publications
              where project_id = ?1 and post_id = ?2
          )
    `)
    const purgeApprovalRequestsStatement = sql.statement<
        void,
        [projectId: string, postId: string]
    >(`
        delete from publication_approval_requests
        where project_id = ?1
          and publication_id in (
              select id from publications
              where project_id = ?1 and post_id = ?2
          )
    `)
    const purgeDraftAdoptionsStatement = sql.statement<void, [projectId: string, postId: string]>(`
        delete from publication_draft_adoptions
        where project_id = ?1
          and publication_id in (
              select id from publications
              where project_id = ?1 and post_id = ?2
          )
    `)
    const purgeProviderObservationsStatement = sql.statement<
        void,
        [projectId: string, postId: string]
    >(`
        delete from provider_analytics_observations
        where project_id = ?1
          and postdot_entity_type = 'publication'
          and postdot_entity_id in (
              select id from publications
              where project_id = ?1 and post_id = ?2
          )
    `)
    const purgePostStatement = sql.statement<
        { changes: number },
        [projectId: string, postId: string]
    >(`
        delete from posts
        where project_id = ?1
          and id = ?2
          and deleted_at is not null
    `)
    const listTrashedPostsStatement = sql.statement<TrashedPostRow, [projectId: string]>(`
        select posts.id,
               posts.project_id as projectId,
               posts.title,
               posts.source_content as sourceContentJson,
               posts.created_at as createdAt,
               posts.deleted_at as deletedAt,
               posts.deleted_by_actor_id as deletedByActorId,
               actors.display_name as deletedByDisplayName
        from posts
        left join actors
            on actors.project_id = posts.project_id
           and actors.id = posts.deleted_by_actor_id
        where posts.project_id = ?1
          and posts.deleted_at is not null
        order by posts.deleted_at desc, posts.id
    `)
    const listTrashedPublicationsStatement = sql.statement<
        TrashedPublicationRow,
        [projectId: string]
    >(`
        select publications.id,
               publications.post_id as postId,
               publications.channel_id as channelId,
               channels.name as channelName,
               publications.state,
               publications.delivery_mode as deliveryMode,
               publications.scheduled_at as scheduledAt,
               publications.published_at as publishedAt,
               publications.external_url as externalUrl
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        where publications.project_id = ?1
          and posts.deleted_at is not null
        order by publications.created_at, publications.id
    `)
    const listExpiredPostsStatement = sql.statement<
        { readonly projectId: string; readonly id: string },
        [deletedBefore: number, limit: number]
    >(`
        select project_id as projectId, id
        from posts
        where deleted_at is not null
          and deleted_at <= ?1
        order by deleted_at, id
        limit ?2
    `)
    const loadSystemActorStatement = sql.statement<{ readonly id: string }, [projectId: string]>(`
        select id
        from actors
        where project_id = ?1
          and kind = 'system'
        order by created_at, id
        limit 1
    `)
    const loadDeletedByActorStatement = sql.statement<
        { readonly actorId: string | null },
        [projectId: string, postId: string]
    >(`
        select deleted_by_actor_id as actorId
        from posts
        where project_id = ?1
          and id = ?2
    `)
    const loadProjectPolicyStatement = sql.statement<
        {
            readonly editorsRemovePublishedPosts: number
            readonly latePostLimitMinutes: number | null
        },
        [projectId: string]
    >(`
        select editors_remove_published_posts as editorsRemovePublishedPosts,
               late_post_limit_minutes as latePostLimitMinutes
        from projects
        where id = ?1
    `)
    const updateProjectPolicyStatement = sql.statement<
        { changes: number },
        [value: number, updatedAt: number, projectId: string, lateLimit: number | null]
    >(`
        update projects
        set editors_remove_published_posts = ?1,
            late_post_limit_minutes = ?4,
            updated_at = ?2
        where id = ?3
    `)

    async function editorsMayRemovePublished(projectId: string) {
        return (await loadProjectPolicyStatement.get(projectId))?.editorsRemovePublishedPosts === 1
    }

    async function mayRemovePublished(projectId: string, role: PostTrashActorRole) {
        return role === 'owner' || (await editorsMayRemovePublished(projectId))
    }

    function stateCounts(rows: readonly PublicationRow[]) {
        const counts: Partial<Record<PublicationState, number>> = {}
        for (const row of rows) counts[row.state] = (counts[row.state] ?? 0) + 1
        return counts
    }

    async function loadTrashedPost(projectId: string, postId: string): Promise<TrashedPost | null> {
        const posts = await listTrashedPostsStatement.all(projectId)
        const row = posts.find(post => post.id === postId)
        if (row === undefined) return null
        const publications = (await listTrashedPublicationsStatement.all(projectId)).filter(
            publication => publication.postId === postId
        )
        return toTrashedPost(row, publications)
    }

    const deletePostTransaction = defineTransaction(
        database,
        async (input: DeletePostInput): Promise<DeletePostResult> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return { kind: 'not_found' }
            const post = await loadPostStateStatement.get(input.projectId, input.postId)
            if (post === null) return { kind: 'not_found' }
            if (post.deletedAt !== null) return { kind: 'in_trash' }

            const rows = await listPostPublicationsStatement.all(input.projectId, input.postId)
            const jobs = new Map<string, ActiveJobRow>()
            for (const row of rows) {
                const job = await options.loadActiveJob(input.projectId, row.id)
                if (job !== null) jobs.set(row.id, job)
            }

            // A channel being sent or removed on its platform, or one whose outcome nobody
            // recorded yet, keeps the post. A removal claim past its lease was abandoned by a
            // stopped server and no longer holds the post.
            const checkedAt = options.now()
            const sending = new Set(
                (await activePlatformChanges.all(input.projectId, input.postId, checkedAt)).map(
                    edit => edit.publicationId
                )
            )
            for (const row of rows) {
                const job = jobs.get(row.id)
                if (
                    row.state === 'publishing' ||
                    (row.remoteRemovalState === 'running' &&
                        (row.remoteRemovalLeaseExpiresAt ?? 0) >= checkedAt) ||
                    job?.state === 'running' ||
                    (job?.state === 'pending' &&
                        (await resumableUploadCheckpoints.hasCheckpoint(input.projectId, job.id)))
                )
                    sending.add(row.id)
            }
            if (sending.size > 0) return { kind: 'sending', publicationIds: [...sending] }
            const ambiguous = rows.filter(row => row.state === 'ambiguous').map(row => row.id)
            if (ambiguous.length > 0) return { kind: 'needs_answer', publicationIds: ambiguous }

            const published = rows.filter(row => row.state === 'published').map(row => row.id)
            if (
                published.length > 0 &&
                !(await mayRemovePublished(input.projectId, input.actorRole))
            )
                return { kind: 'published_forbidden', publicationIds: published }
            if (input.expectedPublishedPublicationIds !== undefined) {
                const expected = new Set(input.expectedPublishedPublicationIds)
                if (expected.size !== published.length || published.some(id => !expected.has(id)))
                    return { kind: 'published_changed', publicationIds: published }
            }

            const actor = toActor(actorRow)
            const timestamp = requireTimestamp(options.now(), 'now')
            const counts = stateCounts(rows)

            for (const row of rows) {
                const job = jobs.get(row.id) ?? null
                const provider =
                    row.deliveryMode === 'manual'
                        ? 'manual'
                        : await options.loadProvider(input.projectId, row.channelId)
                if (cancelledOnDelete.has(row.state)) {
                    const current = toPublication(row)
                    const next = transitionPublication({
                        publication: current,
                        to: 'cancelled',
                        actor,
                        now: Math.max(timestamp, current.updatedAt),
                    })
                    const result = await cancelPublicationStatement.run(
                        next.stateChangedByActorId,
                        next.updatedAt,
                        input.projectId,
                        next.id,
                        current.updatedAt
                    )
                    if (result.changes !== 1)
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not cancel publication ${next.id}`
                        )
                    await options.insertAuditEvent({
                        id: options.createId(),
                        projectId: input.projectId,
                        actorId: actor.id,
                        action: 'publication.cancelled',
                        entityType: 'publication',
                        entityId: next.id,
                        metadataJson: JSON.stringify({
                            fromState: current.state,
                            toState: next.state,
                            scheduledAt: current.scheduledAt,
                            deliveryMode: next.deliveryMode,
                            provider,
                            postId: input.postId,
                            channelId: next.channelId,
                            reason: 'post_deleted',
                        }),
                        createdAt: timestamp,
                    })
                }
                // A failed channel may hold a pending retry; it must not run from the trash.
                if (job !== null && job.state === 'pending') {
                    if (!(await options.cancelPendingJob(input.projectId, job.id, timestamp)))
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not cancel job ${job.id}`
                        )
                    await options.insertAuditEvent({
                        id: options.createId(),
                        projectId: input.projectId,
                        actorId: actor.id,
                        action: 'publication.execution.cancelled',
                        entityType: 'publication',
                        entityId: row.id,
                        metadataJson: JSON.stringify({
                            jobId: job.id,
                            attempt: job.attempts,
                            occurredAt: timestamp,
                            cancelledAt: timestamp,
                            runAt: job.runAt,
                            fromState: row.state,
                            toState: cancelledOnDelete.has(row.state) ? 'cancelled' : row.state,
                            deliveryMode: row.deliveryMode,
                            provider,
                            lifecycleEvent: 'post.deleted',
                        }),
                        createdAt: timestamp,
                    })
                }
            }

            const marked = await markDeletedStatement.run(
                timestamp,
                actor.id,
                input.projectId,
                input.postId
            )
            if (marked.changes !== 1)
                throw new DomainInvariantError('claim_mismatch', 'Could not delete the post')
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'post.deleted',
                entityType: 'post',
                entityId: input.postId,
                metadataJson: JSON.stringify({
                    publicationCount: rows.length,
                    states: counts,
                    publishedPublicationIds: published,
                }),
                createdAt: timestamp,
            })

            const trashed = await loadTrashedPost(input.projectId, input.postId)
            if (trashed === null)
                throw new DomainInvariantError('claim_mismatch', 'Could not read the deleted post')
            return { kind: 'deleted', post: trashed }
        }
    )

    const restorePostTransaction = defineTransaction(
        database,
        async (input: RestorePostInput): Promise<RestorePostResult> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return { kind: 'not_found' }
            const post = await loadPostStateStatement.get(input.projectId, input.postId)
            if (post === null || post.deletedAt === null) return { kind: 'not_found' }
            const rows = await listPostPublicationsStatement.all(input.projectId, input.postId)
            const published = rows.filter(row => row.state === 'published').map(row => row.id)
            if (
                published.length > 0 &&
                !(await mayRemovePublished(input.projectId, input.actorRole))
            )
                return { kind: 'published_forbidden', publicationIds: published }

            const restored = await markRestoredStatement.run(input.projectId, input.postId)
            if (restored.changes !== 1)
                throw new DomainInvariantError('claim_mismatch', 'Could not restore the post')
            const timestamp = requireTimestamp(options.now(), 'now')
            // Nothing is rescheduled: cancelled channels stay cancelled (ADR-094, ADR-107).
            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actorRow.id,
                action: 'post.restored',
                entityType: 'post',
                entityId: input.postId,
                metadataJson: JSON.stringify({
                    deletedAt: post.deletedAt,
                    publicationCount: rows.length,
                    states: stateCounts(rows),
                }),
                createdAt: timestamp,
            })
            return { kind: 'restored' }
        }
    )

    async function purge(projectId: string, postId: string, actorId: string, automatic: boolean) {
        const post = await loadPostStateStatement.get(projectId, postId)
        if (post === null || post.deletedAt === null) return false
        const rows = await listPostPublicationsStatement.all(projectId, postId)
        const timestamp = requireTimestamp(options.now(), 'now')
        // Delivery counts come from the journal; these facts keep each channel attributed once
        // the publication rows are gone.
        for (const row of rows) {
            await options.insertAuditEvent({
                id: options.createId(),
                projectId,
                actorId,
                action: 'publication.purged',
                entityType: 'publication',
                entityId: row.id,
                metadataJson: JSON.stringify({
                    postId,
                    channelId: row.channelId,
                    deliveryMode: row.deliveryMode,
                    state: row.state,
                }),
                createdAt: timestamp,
            })
        }
        // Remove tables that reference target/media revisions with ON DELETE RESTRICT, plus
        // polymorphic provider analytics observations, before cascading from posts (ADR-107).
        await purgeExecutionRevisionMediaStatement.run(projectId, postId)
        await purgeExecutionRevisionsStatement.run(projectId, postId)
        await purgeApprovalRequestsStatement.run(projectId, postId)
        await purgeDraftAdoptionsStatement.run(projectId, postId)
        await purgeProviderObservationsStatement.run(projectId, postId)
        const removed = await purgePostStatement.run(projectId, postId)
        if (removed.changes !== 1)
            throw new DomainInvariantError('claim_mismatch', 'Could not delete the post forever')
        await options.insertAuditEvent({
            id: options.createId(),
            projectId,
            actorId,
            action: 'post.purged',
            entityType: 'post',
            entityId: postId,
            metadataJson: JSON.stringify({
                deletedAt: post.deletedAt,
                automatic,
                publicationCount: rows.length,
                states: stateCounts(rows),
                channelIds: [...new Set(rows.map(row => row.channelId))],
            }),
            createdAt: timestamp,
        })
        return true
    }

    const purgePostTransaction = defineTransaction(
        database,
        async (input: PurgePostInput): Promise<PurgePostResult> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return { kind: 'not_found' }
            return (await purge(input.projectId, input.postId, actorRow.id, false))
                ? { kind: 'purged' }
                : { kind: 'not_found' }
        }
    )

    const purgeExpiredTransaction = defineTransaction(
        database,
        async (projectId: string, postId: string, deletedBefore: number): Promise<boolean> => {
            const post = await loadPostStateStatement.get(projectId, postId)
            // Restored, or deleted again more recently, since it was listed.
            if (post?.deletedAt == null || post.deletedAt > deletedBefore) return false
            const actorId =
                (await loadSystemActorStatement.get(projectId))?.id ??
                (await loadDeletedByActorStatement.get(projectId, postId))?.actorId ??
                null
            if (actorId === null) return false
            return purge(projectId, postId, actorId, true)
        }
    )

    const updateProjectPolicyTransaction = defineTransaction(
        database,
        async (input: UpdateProjectPostPolicyInput): Promise<ProjectPostPolicy | null> => {
            const currentPolicy = await loadProjectPolicyStatement.get(input.projectId)
            if (currentPolicy === null) return null
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            // Workspace owners/administrators may change a project's policy without a direct
            // project grant (ADR-107); attribute the journal row to the project system actor and
            // record the acting subject in metadata.
            const auditActorId =
                actorRow?.id ?? (await loadSystemActorStatement.get(input.projectId))?.id ?? null
            if (auditActorId === null) return null
            const before = toPolicy(currentPolicy)
            const after: ProjectPostPolicy = {
                editorsCanRemovePublishedPosts:
                    input.editorsCanRemovePublishedPosts ?? before.editorsCanRemovePublishedPosts,
                latePostLimitMinutes:
                    input.latePostLimitMinutes === undefined
                        ? before.latePostLimitMinutes
                        : input.latePostLimitMinutes,
            }
            const changes = (
                [
                    ['editors_remove_published_posts', 'editorsCanRemovePublishedPosts'],
                    ['late_post_limit_minutes', 'latePostLimitMinutes'],
                ] as const
            ).filter(([, field]) => before[field] !== after[field])
            if (changes.length === 0) return before
            const timestamp = requireTimestamp(options.now(), 'now')
            const updated = await updateProjectPolicyStatement.run(
                after.editorsCanRemovePublishedPosts ? 1 : 0,
                timestamp,
                input.projectId,
                after.latePostLimitMinutes
            )
            if (updated.changes !== 1) return null
            for (const [setting, field] of changes)
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: auditActorId,
                    action: 'project.policy.updated',
                    entityType: 'project',
                    entityId: input.projectId,
                    metadataJson: JSON.stringify({
                        setting,
                        from: before[field],
                        to: after[field],
                        ...(actorRow === null ? { actorSubjectId: input.subjectId } : {}),
                    }),
                    createdAt: timestamp,
                })
            return after
        }
    )

    return {
        /** Moves a post to the trash, cancelling what is still scheduled in the same step. */
        async deletePost(input: DeletePostInput): Promise<DeletePostResult> {
            return deletePostTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                postId: requireNonBlank(input.postId, 'postId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        /** Brings a post back from the trash exactly as it was; nothing is rescheduled. */
        async restorePost(input: RestorePostInput): Promise<RestorePostResult> {
            return restorePostTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                postId: requireNonBlank(input.postId, 'postId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        /** Deletes a post in the trash forever; its publications go with it. */
        async purgePost(input: PurgePostInput): Promise<PurgePostResult> {
            return purgePostTransaction.immediate({
                projectId: requireNonBlank(input.projectId, 'projectId'),
                postId: requireNonBlank(input.postId, 'postId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        async listTrashedPosts(projectId: string, subjectId: string) {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                if (
                    (await options.loadActor(
                        normalizedProjectId,
                        requireNonBlank(subjectId, 'subjectId')
                    )) === null
                )
                    return null
                const posts = await listTrashedPostsStatement.all(normalizedProjectId)
                const byPost = new Map<string, TrashedPublicationRow[]>()
                for (const row of await listTrashedPublicationsStatement.all(normalizedProjectId)) {
                    const list = byPost.get(row.postId) ?? []
                    list.push(row)
                    byPost.set(row.postId, list)
                }
                return posts.map(post => toTrashedPost(post, byPost.get(post.id) ?? []))
            }, 'deferred')
        },

        /**
         * Deletes forever every post that has been in the trash since `deletedBefore`, at most
         * `limit` per call, each in its own transaction. Returns how many were purged.
         */
        async purgeExpiredPosts(input: {
            readonly deletedBefore: number
            readonly limit?: number
        }): Promise<number> {
            const deletedBefore = requireTimestamp(input.deletedBefore, 'deletedBefore')
            const expired = await listExpiredPostsStatement.all(deletedBefore, input.limit ?? 100)
            let purged = 0
            for (const post of expired) {
                if (await purgeExpiredTransaction.immediate(post.projectId, post.id, deletedBefore))
                    purged += 1
            }
            return purged
        },

        async isPostInTrash(projectId: string, postId: string): Promise<boolean> {
            return (
                ((await loadPostStateStatement.get(projectId, postId))?.deletedAt ?? null) !== null
            )
        },

        async isPublicationInTrash(projectId: string, publicationId: string): Promise<boolean> {
            return (
                ((await loadPublicationPostStateStatement.get(projectId, publicationId))
                    ?.deletedAt ?? null) !== null
            )
        },

        async getProjectPostPolicy(projectId: string): Promise<ProjectPostPolicy | null> {
            const row = await loadProjectPolicyStatement.get(
                requireNonBlank(projectId, 'projectId')
            )
            return row === null ? null : toPolicy(row)
        },

        async updateProjectPostPolicy(
            input: UpdateProjectPostPolicyInput
        ): Promise<ProjectPostPolicy | null> {
            return updateProjectPolicyTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}

function toPolicy(row: {
    readonly editorsRemovePublishedPosts: number
    readonly latePostLimitMinutes: number | null
}): ProjectPostPolicy {
    return {
        editorsCanRemovePublishedPosts: row.editorsRemovePublishedPosts === 1,
        latePostLimitMinutes:
            row.latePostLimitMinutes === null ? null : Number(row.latePostLimitMinutes),
    }
}

function toTrashedPost(
    row: TrashedPostRow,
    publications: readonly TrashedPublicationRow[]
): TrashedPost {
    return {
        id: row.id,
        projectId: row.projectId,
        title: row.title,
        sourceExcerpt: summarizeSourceExcerpt(parseSourceContent(row.sourceContentJson)),
        createdAt: row.createdAt,
        deletedAt: row.deletedAt,
        deletedBy:
            row.deletedByActorId === null || row.deletedByDisplayName === null
                ? null
                : { id: row.deletedByActorId, displayName: row.deletedByDisplayName },
        publications: publications.map(publication => ({
            id: publication.id,
            channelId: publication.channelId,
            channelName: publication.channelName,
            state: publication.state,
            deliveryMode: publication.deliveryMode,
            scheduledAt: publication.scheduledAt,
            publishedAt: publication.publishedAt,
            externalUrl: publication.externalUrl,
        })),
    }
}
