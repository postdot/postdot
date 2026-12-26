import {
    BACKUP_FAILED_NOTIFICATION_TITLE,
    CLIENT_APPROVED_NOTIFICATION_TITLE,
    LATE_POST_NOTIFICATION_TITLE,
    CLIENT_CHANGES_NOTIFICATION_TITLE,
    CONNECTION_NEEDS_ATTENTION_NOTIFICATION_TITLE,
    WEBHOOK_PAUSED_NOTIFICATION_TITLE,
    webhookPausedNotificationHost,
} from '@postdot/core'

import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'

import type { Notification } from './api'
import { localizeDigits, formatList } from './format'
import { isLocaleLoaded, loadLocale } from './i18n-store'

interface NotificationCopy {
    readonly title: string
}

// Match the complete owned template: kind alone cannot distinguish reconciliation
// or justify replacing custom copy. Stored notification data remains unchanged.
const templates = [
    {
        kind: 'publication_published',
        title: 'Publication delivered',
        body: 'Postdot confirmed that the publication was delivered.',
        titleMessage: m.notification_delivered_title,
    },
    {
        kind: 'publication_failed',
        title: 'Publication failed',
        body: 'The publication could not be delivered and needs attention.',
        titleMessage: m.notification_failed_title,
    },
    {
        kind: 'publication_ambiguous',
        title: 'Publication outcome unknown',
        body: 'Postdot could not confirm whether the publication was delivered.',
        titleMessage: m.notification_uncertain_title,
    },
    {
        kind: 'publication_published',
        title: 'Publication reconciled as delivered',
        body: 'A previously uncertain publication was confirmed as delivered.',
        titleMessage: m.notification_reconciled_delivered_title,
    },
    {
        kind: 'publication_failed',
        title: 'Publication reconciled as failed',
        body: 'A previously uncertain publication was confirmed as failed.',
        titleMessage: m.notification_reconciled_failed_title,
    },
    {
        kind: 'approval_waiting',
        title: 'Approval requested',
        body: 'A publication is waiting for your approval.',
        titleMessage: m.notification_approval_title,
    },
    {
        kind: 'manual_due',
        title: 'Publication due',
        body: 'A manual publication is due now. Publish it by hand.',
        titleMessage: m.notification_manual_due_title,
    },
    {
        kind: 'publication_failed',
        title: LATE_POST_NOTIFICATION_TITLE,
        body: 'Its planned time had passed by too much. Publish it now, choose a new time or cancel it.',
        titleMessage: m.post_late_title,
    },
] as const

export function notificationContent(
    notification: Pick<Notification, 'kind' | 'title' | 'body'>,
    locale: Locale
): NotificationCopy {
    if (
        notification.kind === 'webhook_paused' &&
        notification.title === WEBHOOK_PAUSED_NOTIFICATION_TITLE
    ) {
        return { title: m.notification_webhook_paused_title({}, { locale }) }
    }
    if (
        notification.kind === 'backup_failed' &&
        notification.title === BACKUP_FAILED_NOTIFICATION_TITLE
    ) {
        return { title: m.notification_backup_failed_title({}, { locale }) }
    }
    // A connection alert says the same thing whatever repair it needs; the body names the channel.
    if (
        notification.kind === 'connection_needs_attention' &&
        notification.title === CONNECTION_NEEDS_ATTENTION_NOTIFICATION_TITLE
    ) {
        return { title: m.notification_connection_title({}, { locale }) }
    }
    const personal = notificationPersonalCopy(notification, locale)
    if (personal !== null) return { title: personal }
    // A client decision is stored with one of two owned titles, and its reviewer's name lives in
    // the body, so the kind and title name the line without reading a person out of it.
    if (notification.kind === 'client_review_decided') {
        if (notification.title === CLIENT_APPROVED_NOTIFICATION_TITLE) {
            return { title: m.notification_client_approved_title({}, { locale }) }
        }
        if (notification.title === CLIENT_CHANGES_NOTIFICATION_TITLE) {
            return { title: m.notification_client_changes_title({}, { locale }) }
        }
    }
    const template = templates.find(
        item =>
            item.kind === notification.kind &&
            item.title === notification.title &&
            item.body === notification.body
    )
    if (template === undefined) {
        return { title: notification.title }
    }
    return {
        title: template.titleMessage({}, { locale }),
    }
}

export function notificationOutcome(notification: Pick<Notification, 'kind' | 'title' | 'body'>) {
    const template = templates.find(
        item =>
            item.kind === notification.kind &&
            item.title === notification.title &&
            item.body === notification.body
    )
    if (template === templates[3]) return 'confirmedPublished'
    if (template === templates[4]) return 'confirmedFailed'
    if (notification.title === LATE_POST_NOTIFICATION_TITLE) return 'late'
    if (
        notification.kind === 'publication_failed' ||
        notification.kind === 'webhook_paused' ||
        notification.kind === 'backup_failed'
    )
        return 'failed'
    if (notification.kind === 'publication_ambiguous') return 'ambiguous'
    if (notification.kind === 'approval_waiting') return 'awaitingApproval'
    if (notification.kind === 'manual_due') return 'manualDue'
    if (notification.kind === 'client_review_decided') return 'clientReview'
    return 'published'
}

/**
 * Explicit-locale rendering cannot await a catalog load, and the compiled
 * messages fall back to the base locale while it is pending. Start the load
 * so the next render uses the requested locale; the digit conversion in
 * `notificationChannelSummary` keeps counts in the locale's digits even on
 * that first fallback render.
 */
function ensureLocaleCatalog(locale: Locale): void {
    if (!isLocaleLoaded(locale)) {
        void loadLocale(locale).catch(() => undefined)
    }
}

export function notificationChannelSummary(names: readonly string[], locale: Locale) {
    ensureLocaleCatalog(locale)
    const parts = names.slice(0, 2)
    if (names.length > 2)
        parts.push(
            localizeDigits(
                m.notifications_more_channels({ count: names.length - 2 }, { locale }),
                locale
            )
        )
    return formatList(parts, locale)
}

/** What a notice addressed to one person says: nothing was published, and no channel is named. */
export function notificationPersonalCopy(
    notification: Pick<Notification, 'kind'>,
    locale: Locale
): string | null {
    ensureLocaleCatalog(locale)
    if (notification.kind === 'post_comment_mention')
        return m.personal_notifications_event_post_comment_mention({}, { locale })
    if (notification.kind === 'post_assigned')
        return m.personal_notifications_event_post_assigned_label({}, { locale })
    return null
}

export function notificationOutcomeCopy(
    notification: Notification,
    channels: string,
    locale: Locale
) {
    ensureLocaleCatalog(locale)
    const messages = {
        published: m.notifications_published_on,
        failed: m.notifications_failed_on,
        late: m.notifications_late_label,
        ambiguous: m.notifications_ambiguous_on,
        confirmedPublished: m.notifications_confirmed_published_on,
        confirmedFailed: m.notifications_confirmed_failed_on,
        awaitingApproval: m.notifications_awaiting_on,
        manualDue: m.notifications_due_on,
        clientReview: m.notifications_client_review_on,
    }
    return messages[notificationOutcome(notification)]({ channels }, { locale })
}

/** The localized sentence naming the paused webhook, or null when the stored copy is custom. */
export function notificationWebhookPausedCopy(
    notification: Pick<Notification, 'kind' | 'title' | 'body'>,
    locale: Locale
): string | null {
    if (notification.kind !== 'webhook_paused') return null
    const host = webhookPausedNotificationHost(notification.body)
    return host === null ? null : m.notification_webhook_paused_body({ host }, { locale })
}
