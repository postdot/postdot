import type { Notification } from '@postdot/client'

import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * What a notice says. The server stores its own English sentences: a
 * confirmation after a doubt has the kind of an ordinary result, and only its
 * title tells them apart.
 */
const titles: Readonly<Record<string, StudioMessageKey>> = {
    'Publication reconciled as delivered': studioKey('notification_reconciled_delivered_title'),
    'Publication reconciled as failed': studioKey('notification_reconciled_failed_title'),
    'Client approved the post': studioKey('notification_client_approved_title'),
    'Post not published, too late': studioKey('post_late_title'),
    'Client requested changes': studioKey('notification_client_changes_title'),
}

const kinds: Readonly<Record<string, StudioMessageKey>> = {
    publication_published: studioKey('notification_delivered_title'),
    publication_failed: studioKey('notification_failed_title'),
    publication_ambiguous: studioKey('notification_uncertain_title'),
    approval_waiting: studioKey('notification_approval_title'),
    manual_due: studioKey('notification_manual_due_title'),
    connection_needs_attention: studioKey('notification_connection_title'),
    webhook_paused: studioKey('notification_webhook_paused_title'),
    post_comment_mention: studioKey('personal_notifications_event_post_comment_mention'),
    post_assigned: studioKey('personal_notifications_event_post_assigned_label'),
}

/** Null for a kind a newer server sends: its own title is then shown. */
export function noticeWord({
    kind,
    title,
}: Pick<Notification, 'kind' | 'title'>): StudioMessageKey | null {
    return titles[title] ?? kinds[kind] ?? null
}

/** A notice with what the client's type leaves out of it. */
export interface Notice extends Notification {
    readonly severity?: string
    readonly subject?: { readonly type: string; readonly id: string }
}

/** Notices of one post that say the same thing within ten minutes. */
export interface NoticeGroup {
    readonly lead: Notice
    readonly members: readonly Notice[]
    readonly channels: readonly string[]
    readonly unread: boolean
}

/** The channel a notice is about, which the client's type leaves out. */
function channelOf({ context }: Notification): readonly string[] {
    const channel = (context as { readonly channel?: { readonly name?: string } | null } | null)
        ?.channel
    return channel?.name ? [channel.name] : []
}

const TOGETHER = 10 * 60_000

/**
 * Append one older page to what is on screen, dropping notices already
 * shown. Pages can overlap when a notice arrives between reads, and the
 * list must never show a twin.
 */
export function appendNoticesPage(
    current: readonly Notice[],
    next: readonly Notice[]
): readonly Notice[] {
    const seen = new Set(current.map(({ id }) => id))
    const merged = [...current]
    for (const notice of next) {
        if (seen.has(notice.id)) continue
        seen.add(notice.id)
        merged.push(notice)
    }
    return merged
}

/** Where tapping a notification row should open inside the phone app. */
export type NoticeDestination =
    | {
          readonly kind: 'publication'
          readonly projectId: string
          readonly publicationId: string
      }
    | {
          readonly kind: 'channel'
          readonly projectId: string
          readonly channelId: string | null
      }
    | {
          readonly kind: 'webhook'
          readonly projectId: string
          readonly webhookId: string
      }

export function noticeDestination(
    notice: Pick<Notice, 'kind' | 'projectId' | 'subject'>
): NoticeDestination | null {
    if (notice.projectId === null) return null
    if (notice.subject?.type === 'publication') {
        return {
            kind: 'publication',
            projectId: notice.projectId,
            publicationId: notice.subject.id,
        }
    }
    if (notice.subject?.type === 'channel' || notice.kind === 'connection_needs_attention') {
        return {
            kind: 'channel',
            projectId: notice.projectId,
            channelId: notice.subject?.type === 'channel' ? notice.subject.id : null,
        }
    }
    if (notice.subject?.type === 'webhook_subscription') {
        return {
            kind: 'webhook',
            projectId: notice.projectId,
            webhookId: notice.subject.id,
        }
    }
    return null
}

export function groupNotices(notices: readonly Notice[]): readonly NoticeGroup[] {
    const groups: Notice[][] = []
    for (const notice of [...notices].sort((one, other) => other.createdAt - one.createdAt)) {
        const group =
            notice.context == null
                ? undefined
                : groups.find(
                      ([lead]) =>
                          lead!.context?.postId === notice.context?.postId &&
                          lead!.kind === notice.kind &&
                          lead!.title === notice.title &&
                          lead!.createdAt - notice.createdAt <= TOGETHER
                  )
        if (group === undefined) groups.push([notice])
        else group.push(notice)
    }
    return groups.map(members => ({
        lead: members[0]!,
        members,
        channels: [...new Set(members.flatMap(channelOf))],
        unread: members.some(({ readAt }) => readAt === null),
    }))
}
