import { requireNonBlank, requireTimestamp, shortExcerpt } from '@postdot/core'

import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'

/** Which side of the reply state an inbox read keeps. */
export type ProjectInboxStatus = 'all' | 'unreplied' | 'replied'

export const projectInboxDefaultLimit = 50
export const projectInboxMaximumLimit = 100

export interface ProjectInboxCommentPageRequest {
    readonly projectId: string
    readonly subjectId: string
    readonly channelId?: string | null
    readonly status?: ProjectInboxStatus
    /** Case-insensitive fragment of the comment body or of the author label. */
    readonly query?: string | null
    readonly limit?: number
    readonly offset?: number
}

/**
 * A comment is answered when a reply to it is queued, in flight or delivered. A
 * failed attempt answers nothing, so it never leaves the unreplied view.
 */
export interface ProjectInboxComment {
    readonly id: string
    readonly publicationId: string
    readonly channelId: string
    readonly channelName: string
    readonly provider: string
    /** The author label the platform exposes; on most platforms it is a handle. */
    readonly authorHandle: string | null
    readonly body: string
    readonly publishedAt: number
    readonly replied: boolean
    readonly replyCount: number
    /** A short excerpt of the source post the comment answers. */
    readonly parentPublicationSnippet: string
    /** What the provider said about replying to this comment, before the reply policy. */
    readonly providerCanReply: boolean
    readonly externalUrl: string | null
}

export interface ProjectInboxCommentPage {
    readonly comments: readonly ProjectInboxComment[]
    /** Comments matching the channel and search filters, before the reply-state filter. */
    readonly total: number
    readonly unrepliedCount: number
    readonly nextOffset: number | null
}

/** One comment of a refreshed snapshot, as the inbox stores it. */
export interface ProjectInboxCommentInput {
    readonly id: string
    readonly parentUri: string | null
    readonly depth: number
    readonly canReply?: boolean
    readonly availability: 'available' | 'blocked' | 'not_found' | 'invalid_response'
    readonly authorHandle: string | null
    readonly text: string | null
    readonly createdAt: number | null
    readonly externalUrl: string | null
}

export interface ProjectInboxSnapshotInput {
    readonly projectId: string
    readonly publicationId: string
    readonly fetchedAt: number
    readonly comments: readonly ProjectInboxCommentInput[]
}

/**
 * The comments of a stored snapshot, as the inbox indexes them. A snapshot that
 * is not a snapshot of comments cannot be indexed and is refused rather than
 * written half-read.
 */
export function parseSnapshotComments(snapshotJson: string): readonly ProjectInboxCommentInput[] {
    let decoded: unknown
    try {
        decoded = JSON.parse(snapshotJson)
    } catch {
        throw new Error('Stored comment snapshot is not valid JSON')
    }
    const comments = (decoded as { comments?: unknown })?.comments
    if (!Array.isArray(comments)) throw new Error('Stored comment snapshot has no comments')
    return comments as readonly ProjectInboxCommentInput[]
}

/** The escape character keeps a literal `%` or `_` out of the LIKE pattern. */
function likePattern(value: string): string {
    return `%${value.toLowerCase().replace(/[\\%_]/g, character => `\\${character}`)}%`
}

/** The source post's own words: its title, else its headline, else its body text. */
function snippetSource(title: string | null, sourceContentJson: string): string {
    if (title !== null && title.trim().length > 0) return title
    try {
        const content: unknown = JSON.parse(sourceContentJson)
        if (typeof content !== 'object' || content === null) return ''
        const record = content as { headline?: unknown; body?: unknown }
        if (typeof record.headline === 'string' && record.headline.trim().length > 0)
            return record.headline
        if (typeof record.body === 'object' && record.body !== null) {
            const text = (record.body as { text?: unknown }).text
            if (typeof text === 'string') return text
        }
        return ''
    } catch {
        return ''
    }
}

interface ProjectInboxRow {
    readonly id: string
    readonly publicationId: string
    readonly channelId: string
    readonly channelName: string
    readonly provider: string
    readonly authorHandle: string | null
    readonly body: string
    readonly publishedAt: number
    readonly canReply: number
    readonly externalUrl: string | null
    readonly replyCount: number
    readonly postTitle: string | null
    readonly sourceContent: string
}

interface ProjectInboxCountsRow {
    readonly total: number
    readonly unrepliedCount: number
}

/**
 * Replaces the inbox rows of one publication with the readable comments of a
 * refreshed snapshot. It runs in the caller's transaction, so a snapshot and its
 * inbox rows commit together. A comment without readable text is not part of the
 * inbox: a blocked or deleted reply has nothing an operator can answer.
 */
export async function replaceProjectInboxComments(
    database: DatabaseHandle,
    input: ProjectInboxSnapshotInput
): Promise<void> {
    const projectId = requireNonBlank(input.projectId, 'projectId')
    const publicationId = requireNonBlank(input.publicationId, 'publicationId')
    requireTimestamp(input.fetchedAt, 'inbox fetchedAt')
    const deleteRows = database.sql.statement<never, [string, string]>(
        'delete from project_inbox_comments where project_id = ?1 and publication_id = ?2'
    )
    const insert = database.sql.statement<
        never,
        [
            string,
            string,
            string,
            string | null,
            number,
            string | null,
            string,
            number,
            number,
            string | null,
            number,
        ]
    >(
        'insert into project_inbox_comments (project_id, publication_id, comment_uri, parent_uri, depth, author_handle, body, published_at, can_reply, external_url, fetched_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) on conflict (project_id, publication_id, comment_uri) do nothing'
    )
    await deleteRows.run(projectId, publicationId)
    for (const comment of input.comments) {
        if (comment.availability !== 'available') continue
        const body = comment.text?.trim() ?? ''
        if (body.length === 0) continue
        const commentUri = comment.id.trim()
        if (commentUri.length === 0) continue
        await insert.run(
            projectId,
            publicationId,
            commentUri,
            comment.parentUri,
            comment.depth,
            comment.authorHandle?.trim() || null,
            body,
            comment.createdAt ?? input.fetchedAt,
            comment.canReply === false ? 0 : 1,
            comment.externalUrl,
            input.fetchedAt
        )
    }
}

interface ProjectInboxPendingSnapshotRow {
    readonly publicationId: string
    readonly snapshotJson: string
    readonly lastAttemptAt: number
}

/**
 * Fills the inbox rows of published publications whose snapshot predates the
 * inbox, or whose readable comments were all empty at the last refresh. It is
 * idempotent: a publication that already has rows is skipped, and each snapshot
 * is replaced in its own transaction.
 */
async function backfillProjectInbox(database: DatabaseHandle, projectId: string): Promise<void> {
    const pending = await database.sql
        .statement<ProjectInboxPendingSnapshotRow, [string]>(`
            select snapshots.publication_id as "publicationId",
                   snapshots.snapshot_json as "snapshotJson",
                   snapshots.last_attempt_at as "lastAttemptAt"
            from publication_comment_snapshots as snapshots
            inner join publications
                on publications.project_id = snapshots.project_id
               and publications.id = snapshots.publication_id
            where snapshots.project_id = ?1
              and snapshots.snapshot_json is not null
              and publications.state = 'published'
              and not exists (
                  select 1
                  from project_inbox_comments as comments
                  where comments.project_id = snapshots.project_id
                    and comments.publication_id = snapshots.publication_id
              )
        `)
        .all(projectId)
    for (const row of pending) {
        let comments: readonly ProjectInboxCommentInput[]
        try {
            comments = parseSnapshotComments(row.snapshotJson)
        } catch {
            continue
        }
        await database.sql.transaction(async () => {
            await replaceProjectInboxComments(database, {
                projectId,
                publicationId: row.publicationId,
                fetchedAt: row.lastAttemptAt,
                comments,
            })
        }, 'immediate')
    }
}

export function createProjectInboxStore(database: DatabaseHandle) {
    const access = createAccessStore(database)
    const inboxPage = database.sql.statement<
        ProjectInboxRow,
        [string, string | null, string | null, string, number, number]
    >(`
        select comments.comment_uri as id,
               comments.publication_id as "publicationId",
               publications.channel_id as "channelId",
               channels.name as "channelName",
               channel_profiles.profile_id as provider,
               comments.author_handle as "authorHandle",
               comments.body as body,
               comments.published_at as "publishedAt",
               comments.can_reply as "canReply",
               comments.external_url as "externalUrl",
               posts.title as "postTitle",
               posts.source_content as "sourceContent",
               (
                   select count(*)
                   from publication_comment_replies as replies
                   where replies.project_id = comments.project_id
                     and replies.publication_id = comments.publication_id
                     and replies.parent_uri = comments.comment_uri
                     and replies.state in ('pending', 'running', 'sent')
               ) as "replyCount"
        from project_inbox_comments as comments
        inner join publications
            on publications.project_id = comments.project_id
           and publications.id = comments.publication_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        inner join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        where comments.project_id = ?1
          and posts.deleted_at is null
          and (cast(?2 as text) is null or publications.channel_id = ?2)
          and (
              cast(?3 as text) is null
              or lower(comments.body) like ?3 escape '\\'
              or lower(coalesce(comments.author_handle, '')) like ?3 escape '\\'
          )
          and (
              cast(?4 as text) = 'all'
              or (
                  cast(?4 as text) = 'unreplied'
                  and not exists (
                      select 1
                      from publication_comment_replies as sent
                      where sent.project_id = comments.project_id
                        and sent.publication_id = comments.publication_id
                        and sent.parent_uri = comments.comment_uri
                        and sent.state in ('pending', 'running', 'sent')
                  )
              )
              or (
                  cast(?4 as text) = 'replied'
                  and exists (
                      select 1
                      from publication_comment_replies as sent
                      where sent.project_id = comments.project_id
                        and sent.publication_id = comments.publication_id
                        and sent.parent_uri = comments.comment_uri
                        and sent.state in ('pending', 'running', 'sent')
                  )
              )
          )
        order by comments.published_at desc, comments.comment_uri desc
        limit ?5 offset ?6
    `)
    const inboxCounts = database.sql.statement<
        ProjectInboxCountsRow,
        [string, string | null, string | null]
    >(`
        select count(*) as total,
               coalesce(
                   sum(
                       case
                           when exists (
                               select 1
                               from publication_comment_replies as sent
                               where sent.project_id = comments.project_id
                                 and sent.publication_id = comments.publication_id
                                 and sent.parent_uri = comments.comment_uri
                                 and sent.state in ('pending', 'running', 'sent')
                           ) then 0
                           else 1
                       end
                   ),
                   0
               ) as "unrepliedCount"
        from project_inbox_comments as comments
        inner join publications
            on publications.project_id = comments.project_id
           and publications.id = comments.publication_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        where comments.project_id = ?1
          and posts.deleted_at is null
          and (cast(?2 as text) is null or publications.channel_id = ?2)
          and (
              cast(?3 as text) is null
              or lower(comments.body) like ?3 escape '\\'
              or lower(coalesce(comments.author_handle, '')) like ?3 escape '\\'
          )
    `)

    return {
        /**
         * One indexed page of a project's comments across its published
         * publications, newest first, with the counts an inbox header shows.
         * `null` means the subject cannot read the project.
         */
        async list(
            request: ProjectInboxCommentPageRequest
        ): Promise<ProjectInboxCommentPage | null> {
            const projectId = requireNonBlank(request.projectId, 'projectId')
            const subjectId = requireNonBlank(request.subjectId, 'subjectId')
            const channelId =
                request.channelId === undefined || request.channelId === null
                    ? null
                    : requireNonBlank(request.channelId, 'channelId')
            const status = request.status ?? 'all'
            const query = request.query?.trim() ?? ''
            const limit = Math.min(
                Math.max(request.limit ?? projectInboxDefaultLimit, 1),
                projectInboxMaximumLimit
            )
            const offset = Math.max(request.offset ?? 0, 0)
            if (!(await access.canAccessProject(projectId, subjectId))) return null
            await backfillProjectInbox(database, projectId)
            return database.sql.transaction(async () => {
                const pattern = query.length === 0 ? null : likePattern(query)
                const rows = await inboxPage.all(
                    projectId,
                    channelId,
                    pattern,
                    status,
                    limit + 1,
                    offset
                )
                const counts = await inboxCounts.get(projectId, channelId, pattern)
                return {
                    comments: rows.slice(0, limit).map(row => ({
                        id: row.id,
                        publicationId: row.publicationId,
                        channelId: row.channelId,
                        channelName: row.channelName,
                        provider: row.provider,
                        authorHandle: row.authorHandle,
                        body: row.body,
                        publishedAt: row.publishedAt,
                        replied: Number(row.replyCount) > 0,
                        replyCount: Number(row.replyCount),
                        parentPublicationSnippet: shortExcerpt(
                            snippetSource(row.postTitle, row.sourceContent),
                            120
                        ),
                        providerCanReply: Number(row.canReply) === 1,
                        externalUrl: row.externalUrl,
                    })),
                    total: Number(counts?.total ?? 0),
                    unrepliedCount: Number(counts?.unrepliedCount ?? 0),
                    nextOffset: rows.length > limit ? offset + limit : null,
                }
            }, 'deferred')
        },
    }
}

export type ProjectInboxStore = ReturnType<typeof createProjectInboxStore>
