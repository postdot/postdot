import {
    createUserNotification,
    shortExcerpt,
    DomainInvariantError,
    isPreferenceNotificationKind,
    notificationKinds,
    postAssignedUserId,
    postCommentMentionUserIds,
    projectNotificationTemplate,
    requireNonBlank,
    requireTimestamp,
    type NotificationKind,
    type PreferenceNotificationKind,
    type UserNotification,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'
import { defineTransaction } from './client'
import { createEventJournalStore, parseEventJournalCursor } from './event-journal-store'
import { parseSourceContent } from './manual-store/content-codec'
import { summarizeSourceExcerpt } from './manual-store/mappers'
import {
    createProjectMemberApprovalPolicyReader,
    decidesOwnAgents,
} from './manual-store/project-approval-policy'
import { jsonEachTextFromSql } from './sql/dialect'

const projectionName = 'in-app-notifications-v1'
const defaultListLimit = 50
const maximumListLimit = 100
const defaultProjectionLimit = 100
const maximumProjectionLimit = 500
const notificationCursorPrefix = 'notification:'

interface HumanActorRow {
    readonly id: string
    readonly userId: string
}

interface PreferenceRow {
    readonly enabled: number
}

interface CursorRow {
    readonly cursor: string | null
}

interface NotificationRow {
    readonly id: string
    readonly projectId: string | null
    readonly recipientUserId: string
    readonly recipientActorId: string | null
    readonly sourceEventId: string
    readonly kind: NotificationKind
    readonly severity: UserNotification['severity']
    readonly subjectType: string
    readonly subjectId: string
    readonly title: string
    readonly body: string
    readonly readAt: number | null
    readonly archivedAt: number | null
    readonly createdAt: number
}

export interface NotificationPublicationContext {
    readonly postId: string
    readonly postTitle: string
    readonly sourceExcerpt: string | null
    readonly mediaCount: number
    readonly canRetry: boolean
    readonly channel: {
        readonly id: string
        readonly name: string
        readonly imageUrl: string | null
        readonly profileId?: string
    }
    readonly projectId: string
    readonly projectName: string
    readonly scheduledAt: number | null
    readonly state: string
}

interface NotificationContextRow {
    readonly retryable: number
    readonly notificationId: string
    readonly postId: string
    readonly postTitle: string | null
    readonly sourceContent: string
    readonly channelId: string
    readonly channelName: string
    readonly imageUrl: string | null
    readonly profileId: string | null
    readonly projectId: string
    readonly projectName: string
    readonly scheduledAt: number | null
    readonly state: string
}

export interface NotificationPreference {
    readonly kind: PreferenceNotificationKind
    readonly inAppEnabled: boolean
}

export interface ProjectNotificationsResult {
    readonly scanned: number
    readonly created: number
    readonly hasMore: boolean
}

export interface ListNotificationsInput {
    readonly projectId: string
    readonly subjectId: string
    readonly includeArchived?: boolean
    readonly limit?: number
    readonly before?: string | null
}

export interface NotificationInboxPage {
    readonly items: readonly UserNotification[]
    readonly nextCursor: string | null
}

export interface UpdateNotificationPreferenceInput {
    readonly projectId: string
    readonly subjectId: string
    readonly kind: NotificationKind
    readonly inAppEnabled: boolean
}

export interface ListUserNotificationsInput {
    readonly userId: string
    readonly projectId?: string | null
    readonly includeArchived?: boolean
    readonly limit?: number
    readonly before?: string | null
}

export interface UpdateUserNotificationPreferenceInput {
    readonly userId: string
    readonly kind: NotificationKind
    readonly inAppEnabled: boolean
}

export interface NotificationStoreOptions {
    readonly createId?: () => string
    readonly now?: () => number
}

export function createNotificationStore(
    database: DatabaseHandle,
    options: NotificationStoreOptions = {}
) {
    const sql = database.sql
    const journal = createEventJournalStore(database)
    const createId = options.createId ?? (() => crypto.randomUUID())
    const now = options.now ?? Date.now

    const access = createAccessStore(database)
    const contextScopeCtes = `
        with selected_notifications as materialized (
            select distinct selected.value as id
            from ${jsonEachTextFromSql(sql.dialect, '?2', 'selected')}
        ),
        allowed_projects as materialized (
            select distinct allowed.value as id
            from ${jsonEachTextFromSql(sql.dialect, '?3', 'allowed')}
        )
    `
    const contextStatement = sql.statement<NotificationContextRow, [string, string, string]>(`
        ${contextScopeCtes}
        select notifications.id as notificationId, posts.id as postId, posts.title as postTitle,
               posts.source_content as sourceContent, channels.id as channelId,
               channels.name as channelName, channels.image_url as imageUrl,
               channel_profiles.profile_id as profileId,
               projects.id as projectId, projects.name as projectName,
               publications.scheduled_at as scheduledAt, publications.state as state,
               case when publications.state = 'failed' and publications.delivery_mode = 'automatic'
                   and publications.review_state = 'compatible'
                   and publications.confirmed_destination_revision = channels.destination_revision
                   and exists (
                       select 1 from publication_target_revisions t
                       inner join project_channel_profile_contexts owned
                           on owned.id = t.profile_version_id and owned.project_id = t.project_id
                           and owned.channel_id = publications.channel_id and owned.state <> 'disabled'
                       inner join project_channel_profile_contexts active
                           on active.id = channels.profile_version_id and active.project_id = channels.project_id
                           and active.channel_id = channels.id and active.state <> 'disabled'
                       where t.id = publications.target_revision_id
                           and t.publication_id = publications.id and t.project_id = publications.project_id
                           and t.delivery_mode = 'automatic'
                   )
                   and not exists (
                       select 1 from publishers pub
                       join publisher_connections conn
                           on conn.workspace_id = pub.workspace_id and conn.publisher_id = pub.id
                       join publisher_credentials cred
                           on cred.workspace_id = conn.workspace_id and cred.id = conn.credential_id
                       where pub.workspace_id = projects.workspace_id
                           and pub.channel_id = publications.channel_id
                           and cred.state <> 'active'
                   )
                   and exists (select 1 from jobs j where j.publication_id = publications.id and j.state = 'failed')
                   and not exists (select 1 from jobs j where j.publication_id = publications.id and j.state in ('pending', 'running'))
                   and not exists (select 1 from resource_lifecycles where ((kind = 'project' and resource_id = projects.id) or (kind = 'workspace' and resource_id = projects.workspace_id)) and state <> 'active')
                   then 1 else 0 end as retryable
        from selected_notifications
        inner join notifications on notifications.id = selected_notifications.id
            and notifications.recipient_user_id = ?1
            and notifications.subject_type = 'publication'
        inner join allowed_projects on allowed_projects.id = notifications.project_id
        inner join publications on publications.id = notifications.subject_id
            and publications.project_id = notifications.project_id
        inner join posts on posts.id = publications.post_id and posts.project_id = publications.project_id
        inner join project_channel_contexts as channels on channels.id = publications.channel_id and channels.project_id = publications.project_id
        left join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        inner join projects on projects.id = publications.project_id
        where posts.deleted_at is null
          and not exists (select 1 from resource_lifecycles
              where ((kind = 'project' and resource_id = projects.id) or (kind = 'workspace' and resource_id = projects.workspace_id)) and state in ('deleting', 'deleted'))
    `)
    // Mention notifications are subject to a comment, not a publication; their
    // context is the comment's post (and channel version, when scoped).
    const commentContextStatement = sql.statement<NotificationContextRow, [string, string, string]>(
        `
        ${contextScopeCtes}
        select notifications.id as notificationId, posts.id as postId, posts.title as postTitle,
               posts.source_content as sourceContent,
               coalesce(channels.id, '') as channelId,
               coalesce(channels.name, '') as channelName,
               channels.image_url as imageUrl,
               channel_profiles.profile_id as profileId,
               projects.id as projectId, projects.name as projectName,
               publications.scheduled_at as scheduledAt,
               coalesce(publications.state, 'draft') as state,
               0 as retryable
        from selected_notifications
        inner join notifications on notifications.id = selected_notifications.id
            and notifications.recipient_user_id = ?1
            and notifications.subject_type = 'post_comment'
        inner join allowed_projects on allowed_projects.id = notifications.project_id
        inner join post_comments on post_comments.id = notifications.subject_id
            and post_comments.project_id = notifications.project_id
        inner join posts on posts.id = post_comments.post_id and posts.project_id = post_comments.project_id
        left join publications on publications.id = post_comments.publication_id
            and publications.project_id = post_comments.project_id
        left join project_channel_contexts as channels on channels.id = publications.channel_id
            and channels.project_id = publications.project_id
        left join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        inner join projects on projects.id = post_comments.project_id
        where posts.deleted_at is null
          and not exists (select 1 from resource_lifecycles
              where ((kind = 'project' and resource_id = projects.id) or (kind = 'workspace' and resource_id = projects.workspace_id)) and state in ('deleting', 'deleted'))
    `
    )
    // An assignment is about the post itself: no channel version belongs to it.
    const postContextStatement = sql.statement<NotificationContextRow, [string, string, string]>(`
        ${contextScopeCtes}
        select notifications.id as notificationId, posts.id as postId, posts.title as postTitle,
               posts.source_content as sourceContent, '' as channelId, '' as channelName,
               null as imageUrl, null as profileId,
               projects.id as projectId, projects.name as projectName,
               null as scheduledAt, 'draft' as state, 0 as retryable
        from selected_notifications
        inner join notifications on notifications.id = selected_notifications.id
            and notifications.recipient_user_id = ?1
            and notifications.subject_type = 'post'
        inner join allowed_projects on allowed_projects.id = notifications.project_id
        inner join posts on posts.id = notifications.subject_id
            and posts.project_id = notifications.project_id
        inner join projects on projects.id = posts.project_id
        where posts.deleted_at is null
          and not exists (select 1 from resource_lifecycles
              where ((kind = 'project' and resource_id = projects.id) or (kind = 'workspace' and resource_id = projects.workspace_id)) and state in ('deleting', 'deleted'))
    `)
    const listProjectIdsStatement = sql.statement<{ readonly id: string }, []>(`
        select id from projects order by created_at, id
    `)
    const listProjectUserIdsStatement = sql.statement<
        { readonly userId: string },
        [projectId: string]
    >(`
        select distinct subject_id as userId from actors
        where project_id = ?1
          and kind in ('human', 'agent', 'api_token')
          and subject_id is not null
        order by subject_id
    `)
    const loadHumanActorStatement = sql.statement<
        HumanActorRow,
        [projectId: string, subjectId: string]
    >(`
        select id, subject_id as userId from actors
        where project_id = ?1 and subject_id = ?2 and kind = 'human'
        order by created_at, id limit 1
    `)
    const listHumanActorsStatement = sql.statement<HumanActorRow, [projectId: string]>(`
        select id, subject_id as userId from actors
        where project_id = ?1 and kind = 'human' and subject_id is not null
        order by created_at, id
    `)
    const loadPublicationAuthorStatement = sql.statement<
        { readonly actorId: string },
        [projectId: string, publicationId: string]
    >(`
        select posts.created_by_actor_id as actorId
        from publications
        inner join posts on posts.id = publications.post_id and posts.project_id = publications.project_id
        where publications.project_id = ?1 and publications.id = ?2
    `)
    const loadUserPreferenceStatement = sql.statement<
        PreferenceRow,
        [userId: string, kind: NotificationKind]
    >(`
        select in_app_enabled as enabled from notification_user_preferences
        where user_id = ?1 and kind = ?2
    `)
    const loadPreferenceStatement = sql.statement<
        PreferenceRow,
        [projectId: string, actorId: string, kind: NotificationKind]
    >(`
        select in_app_enabled as enabled from notification_preferences
        where project_id = ?1 and recipient_actor_id = ?2 and kind = ?3
    `)
    const loadCursorStatement = sql.statement<CursorRow, [projectId: string, projection: string]>(`
        select cursor from notification_projection_cursors
        where project_id = ?1 and projection = ?2
    `)
    const insertNotificationStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            projectId: string,
            recipientUserId: string,
            recipientActorId: string,
            sourceEventId: string,
            kind: NotificationKind,
            severity: UserNotification['severity'],
            subjectType: string,
            subjectId: string,
            title: string,
            body: string,
            createdAt: number,
        ]
    >(`
        insert into notifications (
            id, project_id, recipient_user_id, recipient_actor_id, source_event_id,
            kind, severity, subject_type, subject_id, title, body, created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
        on conflict(recipient_user_id, project_id, source_event_id) do nothing
    `)
    const upsertCursorStatement = sql.statement<
        void,
        [id: string, projectId: string, projection: string, cursor: string, timestamp: number]
    >(`
        insert into notification_projection_cursors (
            id, project_id, projection, cursor, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
        on conflict(project_id, projection) do update set
            cursor = excluded.cursor, updated_at = excluded.updated_at
    `)
    const notificationColumns = `
        id, project_id as projectId, recipient_user_id as recipientUserId,
        recipient_actor_id as recipientActorId,
        source_event_id as sourceEventId, kind, severity, subject_type as subjectType,
        subject_id as subjectId, title, body, read_at as readAt,
        archived_at as archivedAt, created_at as createdAt
    `
    // Undoing a manual publication supersedes its delivered notice, permanently and
    // per member: the publish_undone audit fact after this notice was created retires
    // exactly this notification, in every list and count, for every client. A later
    // re-publication projects a new notice; the retired one never resurrects.
    const notSupersededPublished = `not (
        notifications.kind = 'publication_published'
        and notifications.subject_type = 'publication'
        and exists (
            select 1 from audit_events e
            where e.project_id = notifications.project_id
              and e.entity_type = 'publication'
              and e.entity_id = notifications.subject_id
              and e.action = 'publication.publish_undone'
              and e.sequence > (
                  select original.sequence from audit_events original
                  where original.project_id = notifications.project_id
                    and original.id = notifications.source_event_id
              )
        )
    )`
    const listNotificationsStatement = sql.statement<
        NotificationRow,
        [
            projectId: string,
            actorId: string,
            includeArchived: number,
            beforeCreatedAt: number | null,
            beforeId: string | null,
            limit: number,
        ]
    >(`
        select ${notificationColumns} from notifications
        where project_id = ?1 and recipient_actor_id = ?2
          and (?3 = 1 or archived_at is null)
          and ${notSupersededPublished}
          and (
              cast(?4 as bigint) is null
              or created_at < ?4
              or (created_at = ?4 and id < ?5)
          )
        order by created_at desc, id desc limit ?6
    `)
    const listUserNotificationsStatement = sql.statement<
        NotificationRow,
        [
            userId: string,
            projectId: string | null,
            includeArchived: number,
            beforeCreatedAt: number | null,
            beforeId: string | null,
            limit: number,
        ]
    >(`
        select ${notificationColumns} from notifications
        where recipient_user_id = ?1
          and (cast(?2 as text) is null or project_id = ?2)
          and (?3 = 1 or archived_at is null)
          and ${notSupersededPublished}
          and (
              cast(?4 as bigint) is null
              or created_at < ?4
              or (created_at = ?4 and id < ?5)
          )
        order by created_at desc, id desc limit ?6
    `)
    const countUnreadStatement = sql.statement<
        { readonly count: number },
        [projectId: string, actorId: string]
    >(`
        select count(*) as count from notifications
        where project_id = ?1 and recipient_actor_id = ?2
          and read_at is null and archived_at is null
          and ${notSupersededPublished}
    `)
    const countUnreadForUserStatement = sql.statement<
        { readonly count: number },
        [userId: string, projectId: string | null]
    >(`
        select count(*) as count from notifications
        where recipient_user_id = ?1 and (cast(?2 as text) is null or project_id = ?2)
          and read_at is null and archived_at is null
          and ${notSupersededPublished}
    `)
    const loadNotificationStatement = sql.statement<
        NotificationRow,
        [id: string, projectId: string, actorId: string]
    >(`
        select ${notificationColumns} from notifications
        where id = ?1 and project_id = ?2 and recipient_actor_id = ?3
    `)
    const markReadStatement = sql.statement<
        void,
        [readAt: number, id: string, projectId: string, actorId: string]
    >(`
        update notifications set read_at = coalesce(read_at, ?1)
        where id = ?2 and project_id = ?3 and recipient_actor_id = ?4
    `)
    const archiveStatement = sql.statement<
        void,
        [archivedAt: number, id: string, projectId: string, actorId: string]
    >(`
        update notifications set archived_at = coalesce(archived_at, ?1)
        where id = ?2 and project_id = ?3 and recipient_actor_id = ?4
    `)
    const loadUserNotificationStatement = sql.statement<
        NotificationRow,
        [id: string, userId: string]
    >(`
        select ${notificationColumns} from notifications
        where id = ?1 and recipient_user_id = ?2
    `)
    const markUserNotificationReadStatement = sql.statement<
        void,
        [readAt: number, id: string, userId: string]
    >(`
        update notifications set read_at = coalesce(read_at, ?1)
        where id = ?2 and recipient_user_id = ?3
    `)
    const archiveUserNotificationStatement = sql.statement<
        void,
        [archivedAt: number, id: string, userId: string]
    >(`
        update notifications set archived_at = coalesce(archived_at, ?1)
        where id = ?2 and recipient_user_id = ?3
    `)
    const listPreferencesStatement = sql.statement<
        { readonly kind: NotificationKind; readonly enabled: number },
        [projectId: string, actorId: string]
    >(`
        select kind, in_app_enabled as enabled from notification_preferences
        where project_id = ?1 and recipient_actor_id = ?2
    `)
    const upsertPreferenceStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            actorId: string,
            kind: NotificationKind,
            enabled: number,
            timestamp: number,
        ]
    >(`
        insert into notification_preferences (
            id, project_id, recipient_actor_id, kind, in_app_enabled, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?6)
        on conflict(project_id, recipient_actor_id, kind) do update set
            in_app_enabled = excluded.in_app_enabled, updated_at = excluded.updated_at
    `)
    const listUserPreferencesStatement = sql.statement<
        { readonly kind: NotificationKind; readonly enabled: number },
        [userId: string]
    >(`
        select kind, in_app_enabled as enabled from notification_user_preferences
        where user_id = ?1
    `)
    const upsertUserPreferenceStatement = sql.statement<
        void,
        [id: string, userId: string, kind: NotificationKind, enabled: number, timestamp: number]
    >(`
        insert into notification_user_preferences (
            id, user_id, kind, in_app_enabled, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
        on conflict(user_id, kind) do update set
            in_app_enabled = excluded.in_app_enabled, updated_at = excluded.updated_at
    `)

    /**
     * The two project actors a client review decision addresses: the member who shared the link
     * and the post's author. One set, so a member who is both hears it once.
     */
    async function clientReviewActors(
        projectId: string,
        publicationId: string,
        payload: Readonly<Record<string, unknown>>
    ): Promise<ReadonlySet<string>> {
        const actorIds = new Set<string>()
        const sharedBy = payload.sharedByActorId
        if (typeof sharedBy === 'string' && sharedBy.trim().length > 0) actorIds.add(sharedBy)
        const author = await loadPublicationAuthorStatement.get(projectId, publicationId)
        if (author !== null) actorIds.add(author.actorId)
        return actorIds
    }

    const loadApprovalPolicy = createProjectMemberApprovalPolicyReader(database)
    const projectTransaction = defineTransaction(
        database,
        async (projectId: string, limit: number): Promise<ProjectNotificationsResult> => {
            const storedCursor =
                (await loadCursorStatement.get(projectId, projectionName))?.cursor ?? null
            const after = storedCursor === null ? null : parseEventJournalCursor(storedCursor)
            const events = await journal.readAfter({ projectId, after, limit })
            if (events.length === 0) return { scanned: 0, created: 0, hasMore: false }

            // Live editors only, for every kind; memberships are read once.
            const memberships = await access.listProjectMemberships(projectId, { joined: true })
            const editorUserIds = new Set(
                memberships
                    .filter(
                        membership => membership.role === 'owner' || membership.role === 'editor'
                    )
                    .map(membership => membership.userId)
            )
            const recipients = (await listHumanActorsStatement.all(projectId)).filter(recipient =>
                editorUserIds.has(recipient.userId)
            )
            let created = 0
            for (const event of events) {
                const template = projectNotificationTemplate(event)
                if (template === null) continue

                // Whoever asked is not told, except a person whose agent asked and who may decide.
                const requesterId =
                    template.kind === 'approval_waiting'
                        ? (recipients.find(item => item.id === event.actorId)?.userId ?? null)
                        : null
                const approvalRequesterId =
                    requesterId !== null &&
                    event.via !== null &&
                    decidesOwnAgents(await loadApprovalPolicy(projectId, requesterId))
                        ? null
                        : requesterId
                // A client decision reaches the member who shared the link and the post's author,
                // once when they are the same person. The reviewer who decided it has no user.
                const clientReviewActorIds =
                    template.kind === 'client_review_decided'
                        ? await clientReviewActors(projectId, event.subject.id, event.payload)
                        : null
                // A mention reaches only the members it names, never the author.
                const mentionedUserIds =
                    template.kind === 'post_comment_mention'
                        ? new Set(postCommentMentionUserIds(event.payload))
                        : null
                // An assignment reaches only the member it names, never the author.
                const assignedUserId =
                    template.kind === 'post_assigned' ? postAssignedUserId(event.payload) : null
                for (const recipient of recipients) {
                    if (approvalRequesterId !== null && recipient.userId === approvalRequesterId)
                        continue
                    if (clientReviewActorIds !== null && !clientReviewActorIds.has(recipient.id))
                        continue
                    if (mentionedUserIds !== null && !mentionedUserIds.has(recipient.userId))
                        continue
                    if (mentionedUserIds !== null && recipient.id === event.actorId) continue
                    if (assignedUserId !== null && recipient.userId !== assignedUserId) continue
                    if (assignedUserId !== null && recipient.id === event.actorId) continue
                    const preference =
                        (await loadUserPreferenceStatement.get(recipient.userId, template.kind)) ??
                        (await loadPreferenceStatement.get(projectId, recipient.id, template.kind))
                    if (preference?.enabled === 0) continue

                    const notification = createUserNotification({
                        id: createId(),
                        projectId,
                        recipientUserId: recipient.userId,
                        recipientActorId: recipient.id,
                        sourceEventId: event.id,
                        kind: template.kind,
                        severity: template.severity,
                        subject: event.subject,
                        title: template.title,
                        body: template.body,
                        createdAt: event.occurredAt,
                    })
                    created += (
                        await insertNotificationStatement.run(
                            notification.id,
                            projectId,
                            notification.recipientUserId,
                            recipient.id,
                            notification.sourceEventId,
                            notification.kind,
                            notification.severity,
                            notification.subject.type,
                            notification.subject.id,
                            notification.title,
                            notification.body,
                            notification.createdAt
                        )
                    ).changes
                }
            }

            const cursor = events.at(-1)?.cursor
            if (cursor === undefined) {
                throw new DomainInvariantError('invalid_input', 'notification cursor is missing')
            }
            await upsertCursorStatement.run(
                createId(),
                projectId,
                projectionName,
                cursor,
                requireTimestamp(now(), 'now')
            )
            return { scanned: events.length, created, hasMore: events.length === limit }
        }
    )

    async function resolveHumanActor(
        projectId: string,
        subjectId: string
    ): Promise<HumanActorRow | null> {
        return await loadHumanActorStatement.get(
            requireNonBlank(projectId, 'projectId'),
            requireNonBlank(subjectId, 'subjectId')
        )
    }

    return {
        /** Resolve only the loaded page, in one snapshot, without changing stored notifications. */
        async publicationContexts(userId: string, notificationIds: readonly string[]) {
            return database.sql.transaction(async () => {
                const result = new Map<string, NotificationPublicationContext>()
                if (notificationIds.length === 0) return result
                const memberships = await access.listProjectMembershipsForUser(userId)
                const wanted = [
                    userId,
                    JSON.stringify(notificationIds),
                    JSON.stringify(memberships.map(item => item.projectId)),
                ] as const
                const rows = [
                    ...(await contextStatement.all(...wanted)),
                    ...(await commentContextStatement.all(...wanted)),
                    ...(await postContextStatement.all(...wanted)),
                ]
                for (const row of rows) {
                    const content = parseSourceContent(row.sourceContent)
                    result.set(row.notificationId, {
                        postId: row.postId,
                        postTitle:
                            row.postTitle?.trim() ||
                            shortExcerpt(summarizeSourceExcerpt(content) ?? '', 90),
                        sourceExcerpt: summarizeSourceExcerpt(content),
                        mediaCount: content.media.length,
                        canRetry:
                            row.retryable === 1 &&
                            memberships.some(
                                item => item.projectId === row.projectId && item.role !== 'viewer'
                            ),
                        channel: {
                            id: row.channelId,
                            name: row.channelName,
                            imageUrl: row.imageUrl,
                            ...(row.profileId ? { profileId: row.profileId } : {}),
                        },
                        projectId: row.projectId,
                        projectName: row.projectName,
                        scheduledAt: row.scheduledAt,
                        state: row.state,
                    })
                }
                return result
            }, 'deferred')
        },

        async listProjectIds(): Promise<readonly string[]> {
            return (await listProjectIdsStatement.all()).map(row => row.id)
        },

        async listProjectIdsForUser(userId: string): Promise<readonly string[]> {
            // Historical actors survive revocation. Only live grants authorize stream events.
            const memberships = await access.listProjectMembershipsForUser(userId)
            return memberships.map(item => item.projectId).sort()
        },

        async listUserIdsForProjects(projectIds: readonly string[]): Promise<readonly string[]> {
            const users = new Set<string>()
            for (const projectId of projectIds) {
                for (const row of await listProjectUserIdsStatement.all(
                    requireNonBlank(projectId, 'projectId')
                )) {
                    users.add(row.userId)
                }
            }
            return [...users].sort()
        },

        async project(
            projectId: string,
            limit = defaultProjectionLimit
        ): Promise<ProjectNotificationsResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumProjectionLimit) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `notification projection limit must be between 1 and ${maximumProjectionLimit}`
                )
            }
            return projectTransaction.immediate(normalizedProjectId, limit)
        },

        async listForUser(input: ListUserNotificationsInput): Promise<NotificationInboxPage> {
            const userId = requireNonBlank(input.userId, 'userId')
            const projectId =
                input.projectId === undefined || input.projectId === null
                    ? null
                    : requireNonBlank(input.projectId, 'projectId')
            const limit = input.limit ?? defaultListLimit
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumListLimit) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `notification list limit must be between 1 and ${maximumListLimit}`
                )
            }
            const before = parseNotificationCursor(input.before)
            const rows = await listUserNotificationsStatement.all(
                userId,
                projectId,
                input.includeArchived === true ? 1 : 0,
                before?.createdAt ?? null,
                before?.id ?? null,
                limit + 1
            )
            const hasMore = rows.length > limit
            const items = rows.slice(0, limit).map(toNotification)
            const last = hasMore ? items.at(-1) : undefined
            return {
                items,
                nextCursor:
                    last === undefined ? null : encodeNotificationCursor(last.createdAt, last.id),
            }
        },

        async list(input: ListNotificationsInput): Promise<NotificationInboxPage | null> {
            return database.sql.transaction(async () => {
                const actor = await resolveHumanActor(input.projectId, input.subjectId)
                if (actor === null) return null
                const limit = input.limit ?? defaultListLimit
                if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumListLimit) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        `notification list limit must be between 1 and ${maximumListLimit}`
                    )
                }
                const before = parseNotificationCursor(input.before)
                const rows = await listNotificationsStatement.all(
                    input.projectId,
                    actor.id,
                    input.includeArchived === true ? 1 : 0,
                    before?.createdAt ?? null,
                    before?.id ?? null,
                    limit + 1
                )
                const hasMore = rows.length > limit
                const items = rows.slice(0, limit).map(toNotification)
                const last = hasMore ? items.at(-1) : undefined
                return {
                    items,
                    nextCursor:
                        last === undefined
                            ? null
                            : encodeNotificationCursor(last.createdAt, last.id),
                }
            }, 'deferred')
        },

        async countUnread(projectId: string, subjectId: string): Promise<number | null> {
            return database.sql.transaction(async () => {
                const actor = await resolveHumanActor(projectId, subjectId)
                if (actor === null) return null
                return (await countUnreadStatement.get(projectId, actor.id))?.count ?? 0
            }, 'immediate')
        },

        async countUnreadForUser(userId: string, projectId?: string | null): Promise<number> {
            const normalizedUserId = requireNonBlank(userId, 'userId')
            const normalizedProjectId =
                projectId === undefined || projectId === null
                    ? null
                    : requireNonBlank(projectId, 'projectId')
            return (
                (await countUnreadForUserStatement.get(normalizedUserId, normalizedProjectId))
                    ?.count ?? 0
            )
        },

        async markRead(
            projectId: string,
            notificationId: string,
            subjectId: string
        ): Promise<UserNotification | null> {
            return database.sql.transaction(async () => {
                const actor = await resolveHumanActor(projectId, subjectId)
                if (actor === null) return null
                const id = requireNonBlank(notificationId, 'notificationId')
                const existing = await loadNotificationStatement.get(id, projectId, actor.id)
                if (existing === null) return null
                await markReadStatement.run(
                    Math.max(requireTimestamp(now(), 'now'), existing.createdAt),
                    id,
                    projectId,
                    actor.id
                )
                const row = await loadNotificationStatement.get(id, projectId, actor.id)
                return row === null ? null : toNotification(row)
            }, 'immediate')
        },

        async archive(
            projectId: string,
            notificationId: string,
            subjectId: string
        ): Promise<UserNotification | null> {
            return database.sql.transaction(async () => {
                const actor = await resolveHumanActor(projectId, subjectId)
                if (actor === null) return null
                const id = requireNonBlank(notificationId, 'notificationId')
                const existing = await loadNotificationStatement.get(id, projectId, actor.id)
                if (existing === null) return null
                await archiveStatement.run(
                    Math.max(requireTimestamp(now(), 'now'), existing.createdAt),
                    id,
                    projectId,
                    actor.id
                )
                const row = await loadNotificationStatement.get(id, projectId, actor.id)
                return row === null ? null : toNotification(row)
            }, 'immediate')
        },

        async markReadForUser(
            notificationId: string,
            userId: string
        ): Promise<UserNotification | null> {
            return database.sql.transaction(async () => {
                const normalizedUserId = requireNonBlank(userId, 'userId')
                const id = requireNonBlank(notificationId, 'notificationId')
                const existing = await loadUserNotificationStatement.get(id, normalizedUserId)
                if (existing === null) return null
                await markUserNotificationReadStatement.run(
                    Math.max(requireTimestamp(now(), 'now'), existing.createdAt),
                    id,
                    normalizedUserId
                )
                const row = await loadUserNotificationStatement.get(id, normalizedUserId)
                return row === null ? null : toNotification(row)
            }, 'immediate')
        },

        async archiveForUser(
            notificationId: string,
            userId: string
        ): Promise<UserNotification | null> {
            return database.sql.transaction(async () => {
                const normalizedUserId = requireNonBlank(userId, 'userId')
                const id = requireNonBlank(notificationId, 'notificationId')
                const existing = await loadUserNotificationStatement.get(id, normalizedUserId)
                if (existing === null) return null
                await archiveUserNotificationStatement.run(
                    Math.max(requireTimestamp(now(), 'now'), existing.createdAt),
                    id,
                    normalizedUserId
                )
                const row = await loadUserNotificationStatement.get(id, normalizedUserId)
                return row === null ? null : toNotification(row)
            }, 'immediate')
        },

        async listPreferences(
            projectId: string,
            subjectId: string
        ): Promise<readonly NotificationPreference[] | null> {
            return database.sql.transaction(async () => {
                const actor = await resolveHumanActor(projectId, subjectId)
                if (actor === null) return null
                const explicit = new Map(
                    (await listPreferencesStatement.all(projectId, actor.id)).map(
                        row => [row.kind, row.enabled === 1] as const
                    )
                )
                return notificationKinds.map(kind => ({
                    kind,
                    inAppEnabled: explicit.get(kind) ?? true,
                }))
            }, 'deferred')
        },

        async updatePreference(
            input: UpdateNotificationPreferenceInput
        ): Promise<NotificationPreference | null> {
            return database.sql.transaction(async () => {
                const actor = await resolveHumanActor(input.projectId, input.subjectId)
                if (actor === null) return null
                if (!isPreferenceNotificationKind(input.kind)) {
                    throw new DomainInvariantError('invalid_input', 'notification kind is invalid')
                }
                await upsertPreferenceStatement.run(
                    createId(),
                    input.projectId,
                    actor.id,
                    input.kind,
                    input.inAppEnabled ? 1 : 0,
                    requireTimestamp(now(), 'now')
                )
                return { kind: input.kind, inAppEnabled: input.inAppEnabled }
            }, 'immediate')
        },

        async listUserPreferences(userId: string): Promise<readonly NotificationPreference[]> {
            const normalizedUserId = requireNonBlank(userId, 'userId')
            const explicit = new Map(
                (await listUserPreferencesStatement.all(normalizedUserId)).map(
                    row => [row.kind, row.enabled === 1] as const
                )
            )
            return notificationKinds.map(kind => ({
                kind,
                inAppEnabled: explicit.get(kind) ?? true,
            }))
        },

        async updateUserPreference(
            input: UpdateUserNotificationPreferenceInput
        ): Promise<NotificationPreference> {
            const userId = requireNonBlank(input.userId, 'userId')
            if (!isPreferenceNotificationKind(input.kind)) {
                throw new DomainInvariantError('invalid_input', 'notification kind is invalid')
            }
            await upsertUserPreferenceStatement.run(
                createId(),
                userId,
                input.kind,
                input.inAppEnabled ? 1 : 0,
                requireTimestamp(now(), 'now')
            )
            return { kind: input.kind, inAppEnabled: input.inAppEnabled }
        },
    }
}

export type NotificationStore = ReturnType<typeof createNotificationStore>

function encodeNotificationCursor(createdAt: number, id: string): string {
    return `${notificationCursorPrefix}${createdAt}:${encodeURIComponent(id)}`
}

function parseNotificationCursor(
    cursor: string | null | undefined
): { readonly createdAt: number; readonly id: string } | null {
    if (cursor === null || cursor === undefined) return null
    if (!cursor.startsWith(notificationCursorPrefix)) {
        throw new DomainInvariantError('invalid_input', 'notification cursor is invalid')
    }
    const separator = cursor.indexOf(':', notificationCursorPrefix.length)
    if (separator < 0) {
        throw new DomainInvariantError('invalid_input', 'notification cursor is invalid')
    }
    const createdAt = Number(cursor.slice(notificationCursorPrefix.length, separator))
    let id: string
    try {
        id = decodeURIComponent(cursor.slice(separator + 1))
    } catch {
        throw new DomainInvariantError('invalid_input', 'notification cursor is invalid')
    }
    if (
        !Number.isSafeInteger(createdAt) ||
        createdAt < 0 ||
        id.length === 0 ||
        encodeNotificationCursor(createdAt, id) !== cursor
    ) {
        throw new DomainInvariantError('invalid_input', 'notification cursor is invalid')
    }
    return { createdAt, id }
}

function toNotification(row: NotificationRow): UserNotification {
    return createUserNotification({
        id: row.id,
        projectId: row.projectId,
        recipientUserId: row.recipientUserId,
        recipientActorId: row.recipientActorId,
        sourceEventId: row.sourceEventId,
        kind: row.kind,
        severity: row.severity,
        subject: { type: row.subjectType, id: row.subjectId },
        title: row.title,
        body: row.body,
        readAt: row.readAt,
        archivedAt: row.archivedAt,
        createdAt: row.createdAt,
    })
}
