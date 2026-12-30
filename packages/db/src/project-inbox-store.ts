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
 * A comment is answered when a reply to it is queued, in flight, delivered or
 * uncertain. An ambiguous reply counts: the platform may have accepted it, so
 * inviting another send would risk a double post. A failed attempt answers
 * nothing, so it never leaves the unreplied view.
 */
export interface ProjectInboxComment {
    readonly id: string
    readonly publicationId: string
    readonly channelId: string
    readonly channelName: string
    readonly replyExternalId: string | null
    readonly publicationUrl: string | null
    readonly destinationConfirmed: boolean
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

const commentAvailabilities = ['available', 'blocked', 'not_found', 'invalid_response'] as const

function optionalText(value: unknown): string | null {
    return typeof value === 'string' ? value : null
}

function timestamp(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function commentInput(value: unknown): ProjectInboxCommentInput | null {
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    const id = optionalText(record.id)?.trim() ?? ''
    const availability = commentAvailabilities.find(candidate => candidate === record.availability)
    const text = optionalText(record.text)?.trim() ?? ''
    if (id.length === 0 || availability === undefined) return null
    // The inbox holds what an operator can read and answer; a blocked or deleted
    // reply has nothing to show, so it is not a malformed snapshot, just no row.
    if (availability !== 'available' || text.length === 0) return null
    const depth = timestamp(record.depth) ?? 0
    return {
        id,
        parentUri: optionalText(record.parentUri),
        depth,
        ...(typeof record.canReply === 'boolean' ? { canReply: record.canReply } : {}),
        availability,
        authorHandle: optionalText(record.authorHandle),
        text,
        createdAt: timestamp(record.createdAt),
        externalUrl: optionalText(record.externalUrl),
    }
}

/**
 * The readable comments of a stored snapshot, as the inbox indexes them.
 *
 * Stored data is external input: a snapshot can be old, hand-edited or written by
 * a reader that later changed shape. One malformed comment is skipped rather than
 * failing the whole snapshot, so a single bad row can never poison an inbox read
 * or roll back a snapshot save. Comments without readable text are not part of
 * the result: a blocked or deleted reply has nothing an operator can answer. A
 * snapshot that is not a snapshot of comments yields no comments.
 */
export function parseSnapshotComments(snapshotJson: string): readonly ProjectInboxCommentInput[] {
    let decoded: unknown
    try {
        decoded = JSON.parse(snapshotJson)
    } catch {
        return []
    }
    if (typeof decoded !== 'object' || decoded === null) return []
    const comments = (decoded as { comments?: unknown }).comments
    if (!Array.isArray(comments)) return []
    const parsed: ProjectInboxCommentInput[] = []
    for (const comment of comments) {
        const input = commentInput(comment)
        if (input !== null) parsed.push(input)
    }
    return parsed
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
    readonly replyExternalId: string | null
    readonly publicationUrl: string | null
    readonly destinationConfirmed: number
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

interface ProjectInboxSnapshotStateRow {
    readonly lastAttemptAt: number
    readonly indexedAt: number | null
}

/**
 * Records that a snapshot's inbox rows are current. `last_attempt_at` is the
 * attempt the rows were built from, so a marker that equals it means there is
 * nothing left to index, even when the snapshot held no readable comment.
 */
export function markSnapshotIndexed(
    database: DatabaseHandle,
    projectId: string,
    publicationId: string,
    lastAttemptAt: number
) {
    return database.sql
        .statement<never, [number, string, string, number]>(
            'update publication_comment_snapshots set inbox_indexed_at = ?1 where project_id = ?2 and publication_id = ?3 and last_attempt_at = ?4'
        )
        .run(lastAttemptAt, projectId, publicationId, lastAttemptAt)
}

/**
 * Indexes snapshots that predate the inbox, or that were written while the inbox
 * rows were empty. A snapshot is indexed once: the marker above skips it
 * afterwards, so an inbox read never re-scans an empty snapshot.
 *
 * Two guards keep a concurrent refresh safe. The pending read filters on the
 * marker, and each snapshot is re-read inside its own immediate transaction, so a
 * refresh that landed in between wins and the stale snapshot is never written
 * over it. A snapshot that cannot be parsed is indexed as empty rather than
 * retried on every read, and a failure for one publication never breaks the list.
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
              and (
                  snapshots.inbox_indexed_at is null
                  or snapshots.inbox_indexed_at <> snapshots.last_attempt_at
              )
        `)
        .all(projectId)
    if (pending.length === 0) return
    const current = database.sql.statement<ProjectInboxSnapshotStateRow, [string, string]>(
        'select last_attempt_at as "lastAttemptAt", inbox_indexed_at as "indexedAt" from publication_comment_snapshots where project_id = ?1 and publication_id = ?2'
    )
    for (const row of pending) {
        const comments = parseSnapshotComments(row.snapshotJson)
        try {
            await database.sql.transaction(async () => {
                const snapshot = await current.get(projectId, row.publicationId)
                if (
                    snapshot === null ||
                    snapshot.lastAttemptAt !== row.lastAttemptAt ||
                    snapshot.indexedAt === snapshot.lastAttemptAt
                ) {
                    return
                }
                await replaceProjectInboxComments(database, {
                    projectId,
                    publicationId: row.publicationId,
                    fetchedAt: row.lastAttemptAt,
                    comments,
                })
                await markSnapshotIndexed(database, projectId, row.publicationId, row.lastAttemptAt)
            }, 'immediate')
        } catch {
            // One unreadable snapshot must not fail the inbox; the others still index.
        }
    }
}

export function createProjectInboxStore(database: DatabaseHandle) {
    const access = createAccessStore(database)
    const inboxPage = database.sql.statement<
        ProjectInboxRow,
        [string, string | null, string | null, string, number, number]
    >(`
        with page as (
            select comments.project_id,
                   comments.publication_id,
                   comments.comment_uri,
                   comments.author_handle,
                   comments.body,
                   comments.published_at,
                   comments.can_reply,
                   comments.external_url
            from project_inbox_comments as comments
            where comments.project_id = ?1
              and (
                  cast(?3 as text) is null
                  or lower(comments.body) like ?3 escape '\\'
                  or lower(coalesce(comments.author_handle, '')) like ?3 escape '\\'
              )
              and exists (
                  select 1
                  from publications
                  inner join posts
                      on posts.project_id = publications.project_id
                     and posts.id = publications.post_id
                  inner join project_channel_attachments as attachments
                      on attachments.project_id = publications.project_id
                     and attachments.channel_id = publications.channel_id
                  where publications.project_id = comments.project_id
                    and publications.id = comments.publication_id
                    and publications.state = 'published'
                    and posts.deleted_at is null
                    and (cast(?2 as text) is null or publications.channel_id = ?2)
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
                            and sent.state in ('pending', 'running', 'sent', 'ambiguous')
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
                            and sent.state in ('pending', 'running', 'sent', 'ambiguous')
                      )
                  )
              )
            order by comments.published_at desc, comments.comment_uri desc, comments.publication_id desc
            limit ?5 offset ?6
        )
        select page.comment_uri as id,
               page.publication_id as "publicationId",
               publications.channel_id as "channelId",
               channels.name as "channelName",
               case when publications.delivery_mode = 'automatic'
                     and (publications.remote_removal_state is null or publications.remote_removal_state = 'failed')
                    then publications.external_id end as "replyExternalId",
               publications.external_url as "publicationUrl",
               case when publications.confirmed_destination_revision = channels.destination_revision
                    then 1 else 0 end as "destinationConfirmed",
               channel_profiles.profile_id as provider,
               page.author_handle as "authorHandle",
               page.body as body,
               page.published_at as "publishedAt",
               page.can_reply as "canReply",
               page.external_url as "externalUrl",
               posts.title as "postTitle",
               posts.source_content as "sourceContent",
               (
                   select count(*)
                   from publication_comment_replies as replies
                   where replies.project_id = page.project_id
                     and replies.publication_id = page.publication_id
                     and replies.parent_uri = page.comment_uri
                     and replies.state in ('pending', 'running', 'sent', 'ambiguous')
               ) as "replyCount"
        from page
        inner join publications
            on publications.project_id = page.project_id
           and publications.id = page.publication_id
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
        order by page.published_at desc, page.comment_uri desc, page.publication_id desc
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
                                 and sent.state in ('pending', 'running', 'sent', 'ambiguous')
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
          and publications.state = 'published'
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
                        replyExternalId: row.replyExternalId,
                        publicationUrl: row.publicationUrl,
                        destinationConfirmed: row.destinationConfirmed === 1,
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
