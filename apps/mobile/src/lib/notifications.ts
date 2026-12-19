import type { MessageKey } from './i18n'

/**
 * The signed-in user's personal notification settings as the phone reads
 * them: only the mobile push column. The server materializes every
 * event-kind × channel preference (default off), and the mobile channel
 * appears only while a push device is registered for the account, so an
 * absent channel means there is nothing to toggle yet.
 */

export const mobilePushChannelId = 'mobile'

export type PersonalEventKind =
    | 'approval_waiting'
    | 'publication_failed'
    | 'manual_due'
    | 'client_review_decided'
    | 'post_comment_mention'
    | 'connection_needs_attention'
    | 'post_assigned'
    | 'weekly_digest'

export const personalEventKinds: readonly PersonalEventKind[] = [
    'approval_waiting',
    'publication_failed',
    'manual_due',
    'client_review_decided',
    'post_comment_mention',
    'connection_needs_attention',
    'post_assigned',
    'weekly_digest',
]

export interface PersonalNotificationPreference {
    readonly eventKind: PersonalEventKind
    readonly channel: string
    readonly enabled: boolean
}

export interface PersonalNotificationChannel {
    readonly channel: string
    readonly configured: boolean
}

export interface PersonalNotificationSettingsShape {
    readonly preferences: readonly PersonalNotificationPreference[]
    readonly channels: readonly PersonalNotificationChannel[]
}

/** Whether this account has a mobile push channel to toggle. */
export function mobileChannelPresent(settings: PersonalNotificationSettingsShape): boolean {
    return settings.channels.some(channel => channel.channel === mobilePushChannelId)
}

/** The mobile-push toggles in display order, defaulting a missing row off. */
export function mobilePreferences(
    settings: PersonalNotificationSettingsShape
): readonly { readonly eventKind: PersonalEventKind; readonly enabled: boolean }[] {
    return personalEventKinds.map(eventKind => ({
        eventKind,
        enabled:
            settings.preferences.find(
                preference =>
                    preference.eventKind === eventKind && preference.channel === mobilePushChannelId
            )?.enabled ?? false,
    }))
}

/** The catalog word for one event kind's toggle. */
export function notificationKindLabelKey(kind: PersonalEventKind): MessageKey {
    switch (kind) {
        case 'approval_waiting':
            return 'notifications_approval_waiting'
        case 'publication_failed':
            return 'notifications_publication_failed'
        case 'manual_due':
            return 'queue_manual_due'
        case 'client_review_decided':
            return 'notifications_client_review'
        case 'post_comment_mention':
            return 'personal_notifications_event_post_comment_mention'
        case 'connection_needs_attention':
            return 'personal_notifications_event_connection'
        case 'post_assigned':
            return 'personal_notifications_event_post_assigned'
        case 'weekly_digest':
            return 'notifications_weekly_digest'
    }
}

/** One toggle flipped in a settings-shaped list, immutably. */
export function withPreferenceEnabled(
    preferences: readonly PersonalNotificationPreference[],
    eventKind: PersonalEventKind,
    enabled: boolean
): readonly PersonalNotificationPreference[] {
    const existing = preferences.find(
        preference =>
            preference.eventKind === eventKind && preference.channel === mobilePushChannelId
    )
    if (existing === undefined) {
        return [...preferences, { eventKind, channel: mobilePushChannelId, enabled }]
    }
    return preferences.map(preference =>
        preference.eventKind === eventKind && preference.channel === mobilePushChannelId
            ? { ...preference, enabled }
            : preference
    )
}
