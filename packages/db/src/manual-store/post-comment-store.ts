import { createHash } from 'node:crypto'

import {
    createPostComment,
    DomainInvariantError,
    postCommentBodyLimit,
    requireNonBlank,
    requireTimestamp,
    type PostComment,
} from '@postdot/core'

import { actingThrough } from '../acting-through'
import { defineTransaction, type DatabaseHandle } from '../client'
import { toPostComment } from './mappers'
import type { ReviewLinkCommentContext } from './publication-review-link-store'
import type { ActorRow, PostCommentRow } from './rows'

/**
 * Comment threads on posts: feedback that used to live in chat now sits on
 * the post, addressed to teammates with @mentions, closable when settled.
 *
 * One flat thread per post. A comment scoped to a publication speaks about
 * that channel version; an unscoped comment speaks about the whole post.
 * Members write as their project actor (the route checked their editor
 * role and that every mentioned user is an editor or owner of the project);
 * external reviewers write through a review link as that link's reviewer
 * actor, scoped to the link's own channel version.
 *
 * Every write records an audit event (`post_comment.*`) in the same
 * transaction, which is also the domain event the notification projections
 * read: a creation carrying mentions becomes the mention notification.
 */

export type PostCommentAuthorInput =
    | { readonly kind: 'member'; readonly subjectId: string }
    | { readonly kind: 'external'; readonly token: string }

export interface CreatePostCommentInput {
    readonly projectId: string
    readonly postId: string
    /** The channel version commented on; null or absent for the whole post. */
    readonly publicationId?: string | null
    readonly author: PostCommentAuthorInput
    readonly body: string
    /** Project user ids already validated by the caller; members only. */
    readonly mentionUserIds?: readonly string[]
    /** Caller-supplied idempotency key so retrying after a lost response returns the same comment. */
    readonly clientRequestId?: string
}

function deterministicCommentId(
    projectId: string,
    postId: string,
    actorId: string,
    clientRequestId: string
): string {
    const hex = createHash('sha256')
        .update(`postdot:post-comment:v1\0${projectId}\0${postId}\0${actorId}\0${clientRequestId}`)
        .digest('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export interface UpdatePostCommentInput {
    readonly projectId: string
    readonly commentId: string
    readonly author: PostCommentAuthorInput
    readonly body: string
    readonly mentionUserIds?: readonly string[]
}

export interface DeletePostCommentInput {
    readonly projectId: string
    readonly commentId: string
    readonly author: PostCommentAuthorInput
}

export interface SetPostCommentResolvedInput {
    readonly projectId: string
    readonly commentId: string
    readonly author: PostCommentAuthorInput
    readonly resolved: boolean
}

export type PostCommentWriteResult =
    | { readonly kind: 'written'; readonly comment: PostComment }
    | { readonly kind: 'deleted'; readonly comment: PostComment }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'forbidden' }
    | { readonly kind: 'invalid_publication' }
    | { readonly kind: 'link_closed' }

export interface UnresolvedCommentCount {
    readonly postId: string
    readonly publicationId: string | null
    readonly count: number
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

export interface PostCommentStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadReviewLinkCommentContext: (
        token: string
    ) => Promise<ReviewLinkCommentContext | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

interface PostStateRow {
    readonly id: string
    readonly deletedAt: number | null
}

interface PublicationScopeRow {
    readonly id: string
    readonly postId: string
    readonly channelId: string
}

export function createPostCommentStore(database: DatabaseHandle, options: PostCommentStoreOptions) {
    const sql = database.sql

    const loadPostStatement = sql.statement<PostStateRow, [projectId: string, postId: string]>(
        `select "id", "deleted_at" as deletedAt from "posts" where "project_id" = ?1 and "id" = ?2`
    )
    const loadPublicationStatement = sql.statement<
        PublicationScopeRow,
        [projectId: string, publicationId: string]
    >(
        `select "id", "post_id" as postId, "channel_id" as channelId
           from "publications" where "project_id" = ?1 and "id" = ?2`
    )
    const loadCommentStatement = sql.statement<
        PostCommentRow,
        [projectId: string, commentId: string]
    >(
        `select "id", "project_id" as projectId, "post_id" as postId,
                "publication_id" as publicationId, "author_actor_id" as authorActorId,
                "author_user_id" as authorUserId, "review_link_id" as reviewLinkId,
                "author_name" as authorName, "author_via_kind" as authorViaKind,
                "author_via_name" as authorViaName, "body", "mention_user_ids" as mentionUserIds,
                "resolved_at" as resolvedAt, "resolved_by_actor_id" as resolvedByActorId,
                "created_at" as createdAt, "updated_at" as updatedAt
           from "post_comments" where "project_id" = ?1 and "id" = ?2`
    )
    const listCommentsStatement = sql.statement<
        PostCommentRow,
        [projectId: string, postId: string]
    >(
        `select "id", "project_id" as projectId, "post_id" as postId,
                "publication_id" as publicationId, "author_actor_id" as authorActorId,
                "author_user_id" as authorUserId, "review_link_id" as reviewLinkId,
                "author_name" as authorName, "author_via_kind" as authorViaKind,
                "author_via_name" as authorViaName, "body", "mention_user_ids" as mentionUserIds,
                "resolved_at" as resolvedAt, "resolved_by_actor_id" as resolvedByActorId,
                "created_at" as createdAt, "updated_at" as updatedAt
           from "post_comments" where "project_id" = ?1 and "post_id" = ?2
           order by "created_at" asc, "id" asc`
    )
    const insertCommentStatement = sql.statement<
        { changes: number },
        [
            id: string,
            projectId: string,
            postId: string,
            publicationId: string | null,
            authorActorId: string,
            authorUserId: string | null,
            reviewLinkId: string | null,
            authorName: string,
            body: string,
            mentionUserIdsJson: string,
            createdAt: number,
            authorViaKind: string | null,
            authorViaName: string | null,
        ]
    >(
        `insert into "post_comments"
             ("id", "project_id", "post_id", "publication_id", "author_actor_id",
              "author_user_id", "review_link_id", "author_name", "body", "mention_user_ids",
              "resolved_at", "resolved_by_actor_id", "created_at", "updated_at",
              "author_via_kind", "author_via_name")
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, null, null, ?11, ?11, ?12, ?13)
         on conflict ("id") do nothing`
    )
    const updateCommentStatement = sql.statement<
        { changes: number },
        [body: string, mentionUserIdsJson: string, updatedAt: number, projectId: string, id: string]
    >(
        `update "post_comments" set "body" = ?1, "mention_user_ids" = ?2, "updated_at" = ?3
          where "project_id" = ?4 and "id" = ?5`
    )
    const deleteCommentStatement = sql.statement<
        { changes: number },
        [projectId: string, id: string]
    >(`delete from "post_comments" where "project_id" = ?1 and "id" = ?2`)
    const setResolvedStatement = sql.statement<
        { changes: number },
        [
            resolvedAt: number | null,
            resolvedByActorId: string | null,
            updatedAt: number,
            projectId: string,
            id: string,
        ]
    >(
        `update "post_comments"
            set "resolved_at" = ?1, "resolved_by_actor_id" = ?2, "updated_at" = ?3
          where "project_id" = ?4 and "id" = ?5`
    )

    interface ResolvedAuthor {
        readonly actorId: string
        readonly userId: string | null
        readonly reviewLinkId: string | null
        readonly authorName: string
        readonly projectId: string
        readonly postId: string
        readonly publicationId: string | null
        readonly linkClosed: boolean
    }

    async function resolveAuthor(
        input:
            | CreatePostCommentInput
            | UpdatePostCommentInput
            | DeletePostCommentInput
            | SetPostCommentResolvedInput,
        comment: PostComment | null
    ): Promise<ResolvedAuthor | PostCommentWriteResult> {
        if (input.author.kind === 'member') {
            const actor = await options.loadActor(input.projectId, input.author.subjectId)
            if (actor === null) return { kind: 'not_found' }
            return {
                actorId: actor.id,
                userId: input.author.subjectId,
                reviewLinkId: null,
                authorName: actor.displayName,
                projectId: input.projectId,
                postId: comment?.postId ?? '',
                publicationId: comment?.publicationId ?? null,
                linkClosed: false,
            }
        }
        const context = await options.loadReviewLinkCommentContext(input.author.token)
        if (context === null) return { kind: 'not_found' }
        return {
            actorId: context.reviewerActorId,
            userId: null,
            reviewLinkId: context.linkId,
            authorName: context.reviewerName,
            projectId: context.projectId,
            postId: context.postId,
            publicationId: context.publicationId,
            linkClosed: !context.ready,
        }
    }

    function isOwnComment(comment: PostComment, author: ResolvedAuthor): boolean {
        return comment.authorActorId === author.actorId
    }

    async function audit(
        action: string,
        comment: PostComment,
        actorId: string,
        extra: Readonly<Record<string, unknown>>
    ) {
        let channelId: string | null = null
        if (comment.publicationId !== null) {
            const publication = await loadPublicationStatement.get(
                comment.projectId,
                comment.publicationId
            )
            channelId = publication?.channelId ?? null
        }
        await options.insertAuditEvent({
            id: options.createId(),
            projectId: comment.projectId,
            actorId,
            action,
            entityType: 'post_comment',
            entityId: comment.id,
            metadataJson: JSON.stringify({
                postId: comment.postId,
                publicationId: comment.publicationId,
                channelId,
                authorName: comment.authorName,
                ...extra,
            }),
            createdAt: requireTimestamp(options.now(), 'now'),
        })
    }

    const writeTransaction = defineTransaction(
        database,
        async (execute: () => Promise<PostCommentWriteResult>) => await execute()
    ).immediate

    return {
        async createPostComment(input: CreatePostCommentInput): Promise<PostCommentWriteResult> {
            return await writeTransaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const postId = requireNonBlank(input.postId, 'postId')
                const author = await resolveAuthor(input, null)
                if ('kind' in author) return author
                if (author.linkClosed) return { kind: 'link_closed' }
                // A review link names its own project and post; a member's
                // input must agree with the project their actor belongs to.
                const effectiveProjectId =
                    author.reviewLinkId !== null ? author.projectId : projectId
                if (author.reviewLinkId === null && author.projectId !== projectId) {
                    return { kind: 'not_found' }
                }
                const effectivePostId = author.reviewLinkId !== null ? author.postId : postId

                const post = await loadPostStatement.get(effectiveProjectId, effectivePostId)
                if (post === null || post.deletedAt !== null) return { kind: 'not_found' }

                let publicationId: string | null = null
                if (input.publicationId !== null && input.publicationId !== undefined) {
                    const publication = await loadPublicationStatement.get(
                        effectiveProjectId,
                        requireNonBlank(input.publicationId, 'publicationId')
                    )
                    if (publication === null || publication.postId !== effectivePostId) {
                        return { kind: 'invalid_publication' }
                    }
                    if (author.reviewLinkId !== null && publication.id !== author.publicationId) {
                        return { kind: 'invalid_publication' }
                    }
                    publicationId = publication.id
                } else if (author.reviewLinkId !== null) {
                    // A reviewer writes on the one channel version their link shows.
                    publicationId = author.publicationId
                }

                const clientRequestId = input.clientRequestId?.trim()
                const commentId =
                    clientRequestId && clientRequestId.length > 0
                        ? deterministicCommentId(
                              effectiveProjectId,
                              effectivePostId,
                              author.actorId,
                              clientRequestId
                          )
                        : options.createId()
                if (clientRequestId && clientRequestId.length > 0) {
                    const existing = await loadCommentStatement.get(effectiveProjectId, commentId)
                    if (existing !== null && existing.postId === effectivePostId) {
                        return { kind: 'written', comment: toPostComment(existing) }
                    }
                }

                const now = requireTimestamp(options.now(), 'now')
                const comment = createPostComment({
                    id: commentId,
                    now,
                    projectId: effectiveProjectId,
                    postId: effectivePostId,
                    publicationId,
                    authorActorId: author.actorId,
                    authorUserId: author.userId,
                    reviewLinkId: author.reviewLinkId,
                    authorName: author.authorName,
                    authorVia: author.userId === null ? null : actingThrough(author.userId),
                    body: input.body,
                    mentionUserIds: author.reviewLinkId === null ? input.mentionUserIds : [],
                })
                const inserted = await insertCommentStatement.run(
                    comment.id,
                    comment.projectId,
                    comment.postId,
                    comment.publicationId,
                    comment.authorActorId,
                    comment.authorUserId,
                    comment.reviewLinkId,
                    comment.authorName,
                    comment.body,
                    JSON.stringify(comment.mentionUserIds),
                    now,
                    comment.authorVia?.kind ?? null,
                    comment.authorVia?.name ?? null
                )
                if (inserted.changes === 0) {
                    const winner = await loadCommentStatement.get(effectiveProjectId, commentId)
                    if (winner !== null && winner.postId === effectivePostId) {
                        return { kind: 'written', comment: toPostComment(winner) }
                    }
                }
                await audit('post_comment.created', comment, author.actorId, {
                    mentionUserIds: comment.mentionUserIds,
                })
                return { kind: 'written', comment }
            })
        },

        async listPostComments(input: {
            readonly projectId: string
            readonly postId: string
            readonly subjectId: string
        }): Promise<readonly PostComment[] | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(projectId, input.subjectId)
            if (actor === null) return null
            const postId = requireNonBlank(input.postId, 'postId')
            const post = await loadPostStatement.get(projectId, postId)
            if (post === null || post.deletedAt !== null) return null
            const rows = await listCommentsStatement.all(projectId, postId)
            return rows.map(toPostComment)
        },

        async listExternalPostComments(input: {
            readonly token: string
        }): Promise<readonly PostComment[] | null> {
            const context = await options.loadReviewLinkCommentContext(input.token)
            if (context === null) return null
            const rows = await listCommentsStatement.all(context.projectId, context.postId)
            return rows.map(toPostComment)
        },

        async updatePostComment(input: UpdatePostCommentInput): Promise<PostCommentWriteResult> {
            return await writeTransaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const row = await loadCommentStatement.get(
                    projectId,
                    requireNonBlank(input.commentId, 'commentId')
                )
                if (row === null) return { kind: 'not_found' }
                const existing = toPostComment(row)
                const author = await resolveAuthor(input, existing)
                if ('kind' in author) return author
                if (author.linkClosed) return { kind: 'link_closed' }
                if (author.reviewLinkId !== null && existing.postId !== author.postId) {
                    return { kind: 'not_found' }
                }
                if (!isOwnComment(existing, author)) return { kind: 'forbidden' }

                const now = requireTimestamp(options.now(), 'now')
                const body = requireNonBlank(input.body, 'body')
                if (body.length > postCommentBodyLimit) {
                    throw new DomainInvariantError(
                        'invalid_comment_body',
                        `A comment body is at most ${postCommentBodyLimit} characters`
                    )
                }
                const mentionUserIds =
                    author.reviewLinkId === null ? [...new Set(input.mentionUserIds ?? [])] : []
                await updateCommentStatement.run(
                    body,
                    JSON.stringify(mentionUserIds),
                    now,
                    projectId,
                    existing.id
                )
                const comment: PostComment = {
                    ...existing,
                    body,
                    mentionUserIds,
                    updatedAt: now,
                }
                await audit('post_comment.updated', comment, author.actorId, {})
                return { kind: 'written', comment }
            })
        },

        async deletePostComment(input: DeletePostCommentInput): Promise<PostCommentWriteResult> {
            return await writeTransaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const row = await loadCommentStatement.get(
                    projectId,
                    requireNonBlank(input.commentId, 'commentId')
                )
                if (row === null) return { kind: 'not_found' }
                const existing = toPostComment(row)
                const author = await resolveAuthor(input, existing)
                if ('kind' in author) return author
                if (author.linkClosed) return { kind: 'link_closed' }
                if (author.reviewLinkId !== null && existing.postId !== author.postId) {
                    return { kind: 'not_found' }
                }
                if (!isOwnComment(existing, author)) return { kind: 'forbidden' }

                await deleteCommentStatement.run(projectId, existing.id)
                await audit('post_comment.deleted', existing, author.actorId, {})
                return { kind: 'deleted', comment: existing }
            })
        },

        async setPostCommentResolved(
            input: SetPostCommentResolvedInput
        ): Promise<PostCommentWriteResult> {
            return await writeTransaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const row = await loadCommentStatement.get(
                    projectId,
                    requireNonBlank(input.commentId, 'commentId')
                )
                if (row === null) return { kind: 'not_found' }
                const existing = toPostComment(row)
                const author = await resolveAuthor(input, existing)
                if ('kind' in author) return author
                if (author.linkClosed) return { kind: 'link_closed' }
                if (author.reviewLinkId !== null && existing.postId !== author.postId) {
                    return { kind: 'not_found' }
                }
                // Members reaching this store already hold the editor role the
                // route required, so any of them may settle a thread; an
                // external reviewer settles only their own comments.
                if (author.reviewLinkId !== null && !isOwnComment(existing, author)) {
                    return { kind: 'forbidden' }
                }

                const now = requireTimestamp(options.now(), 'now')
                const isResolved = existing.resolvedAt !== null
                if (input.resolved === isResolved) return { kind: 'written', comment: existing }
                await setResolvedStatement.run(
                    input.resolved ? now : null,
                    input.resolved ? author.actorId : null,
                    now,
                    projectId,
                    existing.id
                )
                const comment: PostComment = {
                    ...existing,
                    resolvedAt: input.resolved ? now : null,
                    resolvedByActorId: input.resolved ? author.actorId : null,
                    updatedAt: now,
                }
                await audit(
                    input.resolved ? 'post_comment.resolved' : 'post_comment.reopened',
                    comment,
                    author.actorId,
                    {}
                )
                return { kind: 'written', comment }
            })
        },

        async getUnresolvedCommentCounts(input: {
            readonly projectId: string
            readonly postIds: readonly string[]
        }): Promise<readonly UnresolvedCommentCount[]> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const postIds = [...new Set(input.postIds)]
            if (postIds.length === 0) return []
            const counts: UnresolvedCommentCount[] = []
            for (let start = 0; start < postIds.length; start += 100) {
                const chunk = postIds.slice(start, start + 100)
                const placeholders = chunk.map((_, index) => `?${index + 2}`).join(', ')
                const rows = await sql
                    .statement<
                        { postId: string; publicationId: string | null; count: number },
                        [string, ...string[]]
                    >(
                        `select "post_id" as postId, "publication_id" as publicationId, count(*) as count
                       from "post_comments"
                      where "project_id" = ?1 and "resolved_at" is null
                        and "post_id" in (${placeholders})
                      group by "post_id", "publication_id"`
                    )
                    .all(projectId, ...chunk)
                for (const row of rows) counts.push(row)
            }
            return counts
        },
    }
}
