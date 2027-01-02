import { createHash } from 'node:crypto'

import {
    createPost,
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    type Post,
    type SourceContent,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'
import { jsonGroupArrayTextSql } from '../sql/dialect'
import { canonicalJson } from './content-codec'
import { toActor, toPost } from './mappers'
import { toProject } from './project-channel-mappers'
import type { ActorRow, PostRow, ProjectRow } from './rows'

/**
 * Post assignment and ideas. An idea is a post with no publications: captured
 * in seconds without channels or a date, carrying post-level tags, and turned
 * into a post later by adding destinations in the composer. Assignment names
 * the project member responsible for a post; both writes record audit events
 * (`post.assigned`, `post.unassigned`, `idea.created`) in the same
 * transaction, which is also what the activity feed and the assignment
 * notification projection read.
 */

export interface CreateIdeaInput {
    readonly projectId: string
    readonly subjectId: string
    readonly title?: string | null
    readonly sourceContent: SourceContent
    readonly tagIds?: readonly string[]
    /** Caller-supplied idempotency key so retrying after a lost response returns the same idea. */
    readonly clientRequestId?: string
}

function deterministicIdeaId(projectId: string, actorId: string, clientRequestId: string): string {
    const hex = createHash('sha256')
        .update(`postdot:idea:v1\0${projectId}\0${actorId}\0${clientRequestId}`)
        .digest('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export interface IdeaRecord {
    readonly post: Post
    readonly tagIds: readonly string[]
}

export interface SetPostAssigneeInput {
    readonly projectId: string
    readonly postId: string
    readonly subjectId: string
    /** Project member user id, or null to unassign. */
    readonly assigneeUserId: string | null
}

export type SetPostAssigneeResult =
    | { readonly kind: 'assigned'; readonly post: Post }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'invalid_assignee' }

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

export interface PostIdeaStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

interface PostAssigneeRow {
    readonly id: string
    readonly deletedAt: number | null
    readonly assigneeUserId: string | null
}

interface IdeaPostRow extends PostRow {
    readonly tagIdsJson: string
}

const postColumns = `
    id, project_id as projectId, title, source_content as sourceContentJson,
    source_revision as sourceRevision, created_by_actor_id as createdByActorId,
    assignee_user_id as assigneeUserId, created_at as createdAt, updated_at as updatedAt
`

export function createPostIdeaStore(database: DatabaseHandle, options: PostIdeaStoreOptions) {
    const sql = database.sql

    const loadProjectStatement = sql.statement<ProjectRow, [projectId: string]>(`
        select id, name, time_zone as timeZone,
               primary_category_id as primaryCategoryId, client_id as clientId,
               created_at as createdAt, updated_at as updatedAt
        from projects where id = ?1
    `)
    const loadIdeaByIdStatement = sql.statement<IdeaPostRow, [projectId: string, postId: string]>(`
        select posts.id, posts.project_id as projectId, posts.title,
               posts.source_content as sourceContentJson, posts.source_revision as sourceRevision,
               posts.created_by_actor_id as createdByActorId,
               posts.assignee_user_id as assigneeUserId,
               posts.created_at as createdAt, posts.updated_at as updatedAt,
               coalesce(
                   (
                       select ${jsonGroupArrayTextSql(sql.dialect, 'pt.tag_id')}
                       from post_tags pt
                       where pt.project_id = posts.project_id and pt.post_id = posts.id
                   ),
                   '[]'
               ) as tagIdsJson
        from posts
        where posts.project_id = ?1 and posts.id = ?2
    `)
    const loadPostStatement = sql.statement<PostRow, [string, string]>(`
        select ${postColumns} from posts where project_id = ?1 and id = ?2
    `)
    const loadPostAssigneeStatement = sql.statement<PostAssigneeRow, [string, string]>(
        `select id, deleted_at as deletedAt, assignee_user_id as assigneeUserId
           from posts where project_id = ?1 and id = ?2`
    )
    const loadProjectTagStatement = sql.statement<
        { readonly id: string; readonly state: string },
        [projectId: string, tagId: string]
    >(`select id, state from project_tags where project_id = ?1 and id = ?2`)
    const insertPostStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            title: string | null,
            sourceContentJson: string,
            sourceRevision: number,
            createdByActorId: string,
            now: number,
        ]
    >(
        `insert into posts
             (id, project_id, title, source_content, source_revision,
              created_by_actor_id, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         on conflict (id) do nothing`
    )
    const insertPostTagStatement = sql.statement<
        void,
        [projectId: string, postId: string, tagId: string, createdAt: number]
    >(
        `insert into post_tags (project_id, post_id, tag_id, created_at)
         values (?1, ?2, ?3, ?4)`
    )
    const updateAssigneeStatement = sql.statement<
        { changes: number },
        [assigneeUserId: string | null, updatedAt: number, projectId: string, postId: string]
    >(
        `update posts set assignee_user_id = ?1, updated_at = ?2
          where project_id = ?3 and id = ?4`
    )
    const listIdeasStatement = sql.statement<IdeaPostRow, [projectId: string]>(
        `select ${postColumns},
                coalesce((
                    select ${jsonGroupArrayTextSql(sql.dialect, 'ordered.tag_id')}
                    from (
                        select assignments.tag_id
                        from post_tags as assignments
                        inner join project_tags as tags
                            on tags.project_id = assignments.project_id
                           and tags.id = assignments.tag_id
                        where assignments.project_id = posts.project_id
                          and assignments.post_id = posts.id
                          and tags.state = 'active'
                        order by tags.normalized_name, tags.id
                    ) as ordered
                ), '[]') as tagIdsJson
           from posts
          where posts.project_id = ?1
            and posts.deleted_at is null
            and not exists (
                select 1 from publications
                 where publications.project_id = posts.project_id
                   and publications.post_id = posts.id
            )
          order by posts.updated_at desc, posts.id desc`
    )

    const createTransaction = defineTransaction(
        database,
        async (execute: () => Promise<IdeaRecord | null>) => await execute()
    ).immediate
    const assignTransaction = defineTransaction(
        database,
        async (execute: () => Promise<SetPostAssigneeResult>) => await execute()
    ).immediate

    return {
        async createIdea(input: CreateIdeaInput): Promise<IdeaRecord | null> {
            return createTransaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const actor = await options.loadActor(projectId, input.subjectId)
                if (actor === null) return null
                const projectRow = await loadProjectStatement.get(projectId)
                if (projectRow === null) return null

                const clientRequestId = input.clientRequestId?.trim()
                const ideaId =
                    clientRequestId && clientRequestId.length > 0
                        ? deterministicIdeaId(projectId, actor.id, clientRequestId)
                        : options.createId()
                if (clientRequestId && clientRequestId.length > 0) {
                    const existing = await loadIdeaByIdStatement.get(projectId, ideaId)
                    if (existing !== null) {
                        return { post: toPost(existing), tagIds: parseTagIds(existing.tagIdsJson) }
                    }
                }

                const tagIds =
                    input.tagIds === undefined
                        ? []
                        : [...new Set(input.tagIds.map(tagId => requireNonBlank(tagId, 'tagId')))]
                for (const tagId of tagIds) {
                    const tag = await loadProjectTagStatement.get(projectId, tagId)
                    if (tag === null || tag.state !== 'active') {
                        throw new DomainInvariantError(
                            'invalid_input',
                            `Tag ${tagId} does not belong to project`
                        )
                    }
                }

                const now = requireTimestamp(options.now(), 'now')
                const post = createPost({
                    id: ideaId,
                    project: toProject(projectRow),
                    createdBy: toActor(actor),
                    title: input.title,
                    sourceContent: input.sourceContent,
                    now,
                })
                const inserted = await insertPostStatement.run(
                    post.id,
                    post.projectId,
                    post.title,
                    canonicalJson(post.sourceContent),
                    post.sourceRevision,
                    actor.id,
                    now
                )
                if (inserted.changes === 0) {
                    const winner = await loadIdeaByIdStatement.get(projectId, ideaId)
                    if (winner !== null) {
                        return { post: toPost(winner), tagIds: parseTagIds(winner.tagIdsJson) }
                    }
                }
                for (const tagId of tagIds) {
                    await insertPostTagStatement.run(projectId, post.id, tagId, now)
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: 'idea.created',
                    entityType: 'post',
                    entityId: post.id,
                    metadataJson: JSON.stringify({ postId: post.id, title: post.title }),
                    createdAt: now,
                })
                return { post, tagIds }
            })
        },

        async listIdeas(input: {
            readonly projectId: string
            readonly subjectId: string
        }): Promise<readonly IdeaRecord[] | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(projectId, input.subjectId)
            if (actor === null) return null
            const rows = await listIdeasStatement.all(projectId)
            return rows.map(row => ({
                post: toPost(row),
                tagIds: parseTagIds(row.tagIdsJson),
            }))
        },

        async setPostAssignee(input: SetPostAssigneeInput): Promise<SetPostAssigneeResult> {
            return assignTransaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const actor = await options.loadActor(projectId, input.subjectId)
                if (actor === null) return { kind: 'not_found' }
                const postId = requireNonBlank(input.postId, 'postId')
                const existing = await loadPostAssigneeStatement.get(projectId, postId)
                if (existing === null || existing.deletedAt !== null) {
                    return { kind: 'not_found' }
                }

                let assigneeName: string | null = null
                if (input.assigneeUserId !== null) {
                    const assigneeUserId = requireNonBlank(input.assigneeUserId, 'assigneeUserId')
                    const assignee = await options.loadActor(projectId, assigneeUserId)
                    if (assignee === null || assignee.kind !== 'human') {
                        return { kind: 'invalid_assignee' }
                    }
                    assigneeName = assignee.displayName
                }
                if (existing.assigneeUserId === input.assigneeUserId) {
                    const postRow = await loadPostStatement.get(projectId, postId)
                    return postRow === null
                        ? { kind: 'not_found' }
                        : { kind: 'assigned', post: toPost(postRow) }
                }

                const now = requireTimestamp(options.now(), 'now')
                await updateAssigneeStatement.run(input.assigneeUserId, now, projectId, postId)
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: input.assigneeUserId === null ? 'post.unassigned' : 'post.assigned',
                    entityType: 'post',
                    entityId: postId,
                    metadataJson: JSON.stringify({
                        postId,
                        assigneeUserId: input.assigneeUserId,
                        assigneeName,
                        previousAssigneeUserId: existing.assigneeUserId,
                    }),
                    createdAt: now,
                })
                const postRow = await loadPostStatement.get(projectId, postId)
                return postRow === null
                    ? { kind: 'not_found' }
                    : { kind: 'assigned', post: toPost(postRow) }
            })
        },
    }
}

function parseTagIds(json: string): readonly string[] {
    const parsed: unknown = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((value): value is string => typeof value === 'string')
}
