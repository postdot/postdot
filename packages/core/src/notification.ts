import type { DomainEvent } from './domain-event'
import { DomainInvariantError, requireNonBlank, requireTimestamp } from './invariants'

export const notificationKinds = [
    'publication_published',
    'publication_failed',
    'publication_ambiguous',
    'webhook_paused',
    'approval_waiting',
    'manual_due',
    'client_review_decided',
    'post_comment_mention',
    'connection_needs_attention',
    'post_assigned',
] as const
/** About the installation, not a project: sent to its administrators, who cannot turn them off. */
export const installationNotificationKinds = ['backup_failed'] as const
export type InstallationNotificationKind = (typeof installationNotificationKinds)[number]
export type PreferenceNotificationKind = (typeof notificationKinds)[number]
export type NotificationKind = PreferenceNotificationKind | InstallationNotificationKind

export function isPreferenceNotificationKind(value: string): value is PreferenceNotificationKind {
    return notificationKinds.some(kind => kind === value)
}

function isNotificationKind(value: string): value is NotificationKind {
    return [...notificationKinds, ...installationNotificationKinds].some(kind => kind === value)
}

export const LATE_POST_NOTIFICATION_TITLE = 'Post not published, too late'
export const BACKUP_FAILED_NOTIFICATION_TITLE = 'Backup failed'

/**
 * A channel a person can choose for their own alerts. Channel ids are opaque
 * here: adapters registered by id in the API composition own each provider's
 * setup and sending, and this package only stores and routes the id.
 */
export type PersonalNotificationChannel = string

/**
 * The events a person can route to a personal channel. `weekly_digest` is the only scheduled one:
 * it is planned per member, project and week by the digest runtime rather than projected from a
 * project fact, and it is off until the member turns it on.
 */
export const personalNotificationEventKinds = [
    'approval_waiting',
    'publication_failed',
    'manual_due',
    'client_review_decided',
    'post_comment_mention',
    'connection_needs_attention',
    'post_assigned',
    'weekly_digest',
] as const
export type PersonalNotificationEventKind = (typeof personalNotificationEventKinds)[number]

export function isPersonalNotificationEventKind(
    value: string
): value is PersonalNotificationEventKind {
    return (personalNotificationEventKinds as readonly string[]).includes(value)
}

export const notificationSeverities = ['success', 'warning', 'error'] as const
export type NotificationSeverity = (typeof notificationSeverities)[number]

export interface ProjectNotification {
    readonly id: string
    readonly projectId: string
    readonly recipientActorId: string
    readonly sourceEventId: string
    readonly kind: NotificationKind
    readonly severity: NotificationSeverity
    readonly subject: { readonly type: string; readonly id: string }
    readonly title: string
    readonly body: string
    readonly readAt: number | null
    readonly archivedAt: number | null
    readonly createdAt: number
}

/**
 * A notification shown in the signed-in user's inbox.
 *
 * Publication outcomes currently carry a project, while the nullable project
 * scope leaves room for instance/user notifications that do not belong to one
 * project.
 */
export interface UserNotification {
    readonly id: string
    readonly projectId: string | null
    readonly recipientUserId: string
    readonly recipientActorId: string | null
    readonly sourceEventId: string
    readonly kind: NotificationKind
    readonly severity: NotificationSeverity
    readonly subject: { readonly type: string; readonly id: string }
    readonly title: string
    readonly body: string
    readonly readAt: number | null
    readonly archivedAt: number | null
    readonly createdAt: number
}

export type CreateProjectNotificationInput = Omit<ProjectNotification, 'readAt' | 'archivedAt'> & {
    readonly readAt?: number | null
    readonly archivedAt?: number | null
}

export type CreateUserNotificationInput = Omit<UserNotification, 'readAt' | 'archivedAt'> & {
    readonly readAt?: number | null
    readonly archivedAt?: number | null
}

export interface ProjectNotificationTemplate {
    readonly kind: NotificationKind
    readonly severity: NotificationSeverity
    readonly title: string
    readonly body: string
}

export function createProjectNotification(
    input: CreateProjectNotificationInput
): ProjectNotification {
    if (!isNotificationKind(input.kind)) {
        throw new DomainInvariantError('invalid_input', 'notification kind is invalid')
    }
    if (!notificationSeverities.includes(input.severity)) {
        throw new DomainInvariantError('invalid_input', 'notification severity is invalid')
    }

    const createdAt = requireTimestamp(input.createdAt, 'notification createdAt')
    const readAt = requireOptionalLifecycleTimestamp(input.readAt, createdAt, 'readAt')
    const archivedAt = requireOptionalLifecycleTimestamp(input.archivedAt, createdAt, 'archivedAt')

    return {
        id: requireNonBlank(input.id, 'notification id'),
        projectId: requireNonBlank(input.projectId, 'notification projectId'),
        recipientActorId: requireNonBlank(input.recipientActorId, 'notification recipientActorId'),
        sourceEventId: requireNonBlank(input.sourceEventId, 'notification sourceEventId'),
        kind: input.kind,
        severity: input.severity,
        subject: {
            type: requireNonBlank(input.subject.type, 'notification subject type'),
            id: requireNonBlank(input.subject.id, 'notification subject id'),
        },
        title: requireNonBlank(input.title, 'notification title'),
        body: requireNonBlank(input.body, 'notification body'),
        readAt,
        archivedAt,
        createdAt,
    }
}

export function createUserNotification(input: CreateUserNotificationInput): UserNotification {
    if (!isNotificationKind(input.kind)) {
        throw new DomainInvariantError('invalid_input', 'notification kind is invalid')
    }
    if (!notificationSeverities.includes(input.severity)) {
        throw new DomainInvariantError('invalid_input', 'notification severity is invalid')
    }

    const createdAt = requireTimestamp(input.createdAt, 'notification createdAt')
    const readAt = requireOptionalLifecycleTimestamp(input.readAt, createdAt, 'readAt')
    const archivedAt = requireOptionalLifecycleTimestamp(input.archivedAt, createdAt, 'archivedAt')

    return {
        id: requireNonBlank(input.id, 'notification id'),
        projectId:
            input.projectId === null
                ? null
                : requireNonBlank(input.projectId, 'notification projectId'),
        recipientUserId: requireNonBlank(input.recipientUserId, 'notification recipient user id'),
        recipientActorId:
            input.recipientActorId === null
                ? null
                : requireNonBlank(input.recipientActorId, 'notification recipient actor id'),
        sourceEventId: requireNonBlank(input.sourceEventId, 'notification source event id'),
        kind: input.kind,
        severity: input.severity,
        subject: {
            type: requireNonBlank(input.subject.type, 'notification subject type'),
            id: requireNonBlank(input.subject.id, 'notification subject id'),
        },
        title: requireNonBlank(input.title, 'notification title'),
        body: requireNonBlank(input.body, 'notification body'),
        readAt,
        archivedAt,
        createdAt,
    }
}

export const WEBHOOK_PAUSED_NOTIFICATION_TITLE = 'Webhook paused after delivery failures'

/**
 * A client review decision reaches the member who shared the link and the post's author. The
 * stored title names the decision alone: the reviewer's name travels in the delivery context, so
 * the inbox can localize the line without parsing a person's name out of it.
 */
export const CLIENT_APPROVED_NOTIFICATION_TITLE = 'Client approved the post'
export const CLIENT_CHANGES_NOTIFICATION_TITLE = 'Client requested changes'
const clientApprovedBody = 'A client reviewer approved the post before publication.'
const clientChangesBody = 'A client reviewer asked for changes on the post.'

/** The stored English body names the webhook by the host of its URL. */
export function webhookPausedNotificationBody(host: string): string {
    return `Webhook ${host} was paused after 3 days of failed deliveries.`
}

const webhookPausedBodyPattern = /^Webhook (.+) was paused after 3 days of failed deliveries\.$/

/** The webhook host recorded in a `webhook_paused` notification body, or null for custom copy. */
export function webhookPausedNotificationHost(body: string): string | null {
    return webhookPausedBodyPattern.exec(body)?.[1] ?? null
}

export const POST_COMMENT_MENTION_NOTIFICATION_TITLE = 'Mentioned in a comment'
export const postCommentMentionNotificationBody = 'Someone mentioned you in a comment on a post.'

/** The user ids a comment creation mentioned; empty outside that event shape. */
export function postCommentMentionUserIds(payload: Readonly<Record<string, unknown>>): string[] {
    const value = payload.mentionUserIds
    if (!Array.isArray(value)) return []
    return value.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
    )
}

function optionalPayloadText(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

/** The words of a connection alert, before the recipient's language is applied. */
export const CONNECTION_NEEDS_ATTENTION_NOTIFICATION_TITLE = 'Channel needs attention'

export const CONNECTION_NEEDS_ATTENTION_NOTIFICATION_BODY =
    'A channel needs attention before the next publication.'

/** The two shapes of a connection alert: a grant to restore, or calls that keep failing. */
export type ConnectionAttentionKind = 'reconnect' | 'failing'

export const POST_ASSIGNED_NOTIFICATION_TITLE = 'Post assigned to you'
export const postAssignedNotificationBody = 'Someone assigned a post to you.'

/** The user a post assignment named; null outside that event shape. */
export function postAssignedUserId(payload: Readonly<Record<string, unknown>>): string | null {
    const value = payload.assigneeUserId
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

export function projectNotificationTemplate(
    event: DomainEvent
): ProjectNotificationTemplate | null {
    if (event.version !== 1) return null
    if (event.subject.type === 'post' && event.name === 'post.assigned') {
        if (postAssignedUserId(event.payload) === null) return null
        return {
            kind: 'post_assigned',
            severity: 'warning',
            title: POST_ASSIGNED_NOTIFICATION_TITLE,
            body: postAssignedNotificationBody,
        }
    }
    if (event.subject.type === 'post_comment') {
        // Only a creation that actually mentions someone notifies; resolving
        // or editing a comment never does.
        if (event.name !== 'post_comment.created') return null
        if (postCommentMentionUserIds(event.payload).length === 0) return null
        return {
            kind: 'post_comment_mention',
            severity: 'warning',
            title: POST_COMMENT_MENTION_NOTIFICATION_TITLE,
            body: postCommentMentionNotificationBody,
        }
    }
    if (event.subject.type === 'channel') {
        if (event.name !== 'channel.connection.attention') return null
        const channelName = optionalPayloadText(event.payload.channelName)
        return {
            kind: 'connection_needs_attention',
            severity: 'warning',
            title: CONNECTION_NEEDS_ATTENTION_NOTIFICATION_TITLE,
            body:
                channelName === null
                    ? CONNECTION_NEEDS_ATTENTION_NOTIFICATION_BODY
                    : `${channelName} needs attention before the next publication.`,
        }
    }
    if (event.subject.type === 'webhook_subscription') {
        if (event.name !== 'webhook.paused') return null
        const host = event.payload.host
        return {
            kind: 'webhook_paused',
            severity: 'error',
            title: WEBHOOK_PAUSED_NOTIFICATION_TITLE,
            body: webhookPausedNotificationBody(
                typeof host === 'string' && host.trim().length > 0 ? host : 'URL'
            ),
        }
    }
    if (event.subject.type !== 'publication') return null

    switch (event.name) {
        case 'publication.execution.succeeded':
        case 'publication.published':
            return {
                kind: 'publication_published',
                severity: 'success',
                title: 'Publication delivered',
                body: 'Postdot confirmed that the publication was delivered.',
            }
        case 'publication.execution.failed':
            return {
                kind: 'publication_failed',
                severity: 'error',
                title: 'Publication failed',
                body: 'The publication could not be delivered and needs attention.',
            }
        case 'publication.late':
            return {
                kind: 'publication_failed',
                severity: 'warning',
                title: LATE_POST_NOTIFICATION_TITLE,
                body: 'Its planned time had passed by too much. Publish it now, choose a new time or cancel it.',
            }
        case 'publication.execution.ambiguous':
            return {
                kind: 'publication_ambiguous',
                severity: 'warning',
                title: 'Publication outcome unknown',
                body: 'Postdot could not confirm whether the publication was delivered.',
            }
        case 'publication.reconciled':
            return projectReconciliationTemplate(event.payload.toState)
        case 'publication.approval_requested':
            return {
                kind: 'approval_waiting',
                severity: 'warning',
                title: 'Approval requested',
                body: 'A publication is waiting for your approval.',
            }
        case 'publication.review_link_decided':
            return clientReviewTemplate(event.payload.decision)
        case 'publication.due':
            return {
                kind: 'manual_due',
                severity: 'warning',
                title: 'Publication due',
                body: 'A manual publication is due now. Publish it by hand.',
            }
        default:
            return null
    }
}

/**
 * The decision an external reviewer recorded on a review link, or null for a payload that is not
 * one of the two decisions the page offers.
 */
export function clientReviewTemplate(decision: unknown): ProjectNotificationTemplate | null {
    if (decision === 'approved') {
        return {
            kind: 'client_review_decided',
            severity: 'success',
            title: CLIENT_APPROVED_NOTIFICATION_TITLE,
            body: clientApprovedBody,
        }
    }
    if (decision === 'changes_requested') {
        return {
            kind: 'client_review_decided',
            severity: 'warning',
            title: CLIENT_CHANGES_NOTIFICATION_TITLE,
            body: clientChangesBody,
        }
    }
    return null
}

function projectReconciliationTemplate(toState: unknown): ProjectNotificationTemplate | null {
    if (toState === 'published') {
        return {
            kind: 'publication_published',
            severity: 'success',
            title: 'Publication reconciled as delivered',
            body: 'A previously uncertain publication was confirmed as delivered.',
        }
    }
    if (toState === 'failed') {
        return {
            kind: 'publication_failed',
            severity: 'error',
            title: 'Publication reconciled as failed',
            body: 'A previously uncertain publication was confirmed as failed.',
        }
    }
    return null
}

function requireOptionalLifecycleTimestamp(
    value: number | null | undefined,
    createdAt: number,
    field: string
): number | null {
    if (value === null || value === undefined) return null
    const timestamp = requireTimestamp(value, `notification ${field}`)
    if (timestamp < createdAt) {
        throw new DomainInvariantError(
            'invalid_time',
            `notification ${field} must not precede creation`
        )
    }
    return timestamp
}
