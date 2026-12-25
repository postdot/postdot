import type { PersonalNotificationEventKind, PostdotClient } from '@postdot/client'

import { MobileApiError } from './api'
import { refusalWord } from './refusals'
import { read, routesOf, settled, type Call } from './routes'
import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * How the person is told: which events reach which of their channels, how each channel is set
 * up, and what the list inside Postdot keeps. The rules and the words are those of Studio.
 */

export type PersonalEventKind = PersonalNotificationEventKind
type DeliveryState = 'pending' | 'running' | 'delivered' | 'failed' | 'ambiguous' | null

export interface PersonalChannel {
    readonly channel: string
    readonly configured: boolean
    readonly configuration: Readonly<Record<string, string>>
    readonly secretSet: boolean
    readonly lastDeliveryState: DeliveryState
}

export interface DigestSchedule {
    /** Sunday is 0. */
    readonly weekday: number
    readonly hour: number
    readonly timeZone: string
}

type Preferences = readonly {
    readonly eventKind: PersonalEventKind
    readonly channel: string
    readonly enabled: boolean
}[]

export interface PersonalSettings {
    readonly preferences: Preferences
    readonly channels: readonly PersonalChannel[]
    readonly email: {
        readonly address: string | null
        readonly verified: boolean
        readonly available: boolean
    }
    /** Absent when the installation offers no weekly digest. */
    readonly digest?: {
        readonly schedule: DigestSchedule
        readonly chosen: boolean
        readonly nextRunAt: number
    }
}

export interface InAppNotice {
    readonly kind: string
    readonly inAppEnabled: boolean
}

export interface EmailAlerts {
    readonly enabled: boolean
    readonly email: string | null
    readonly verified: boolean
    readonly available: boolean
    readonly lastDeliveryState: DeliveryState
}

interface Routes {
    readonly user: {
        readonly 'notification-settings': {
            readonly get: Call<PersonalSettings>
            readonly preferences: { readonly patch: Call<unknown, Preferences[number]> }
            readonly digest: { readonly patch: Call<unknown, DigestSchedule> }
            channels(args: { readonly channel: string }): {
                readonly put: Call<unknown, ReturnType<typeof channelInput>>
                readonly delete: Call<unknown>
                readonly test: {
                    readonly post: Call<unknown, Partial<ReturnType<typeof channelInput>>>
                }
                readonly 'digest-preview': {
                    readonly post: Call<
                        { readonly projectName: string },
                        { readonly projectId?: string }
                    >
                }
            }
        }
    }
    readonly 'notification-preferences': {
        (args: { readonly kind: string }): {
            readonly patch: Call<unknown, { readonly inAppEnabled: boolean }>
        }
        readonly get: Call<{ readonly preferences: readonly InAppNotice[] }>
    }
    projects(args: { readonly projectId: string }): {
        readonly 'email-alerts': {
            readonly get: Call<EmailAlerts>
            readonly patch: Call<EmailAlerts, { readonly enabled: boolean }>
        }
    }
}

export const mobilePushChannelId = 'mobile'
export const emailChannelId = 'email'

export const personalEvents: readonly (readonly [PersonalEventKind, StudioMessageKey])[] = [
    ['approval_waiting', studioKey('personal_notifications_event_approval')],
    ['publication_failed', studioKey('personal_notifications_event_failed')],
    ['manual_due', studioKey('personal_notifications_event_manual_due')],
    ['client_review_decided', studioKey('personal_notifications_event_client_review')],
    ['post_comment_mention', studioKey('personal_notifications_event_post_comment_mention')],
    ['connection_needs_attention', studioKey('personal_notifications_event_connection')],
    ['post_assigned', studioKey('personal_notifications_event_post_assigned_label')],
    ['weekly_digest', studioKey('personal_notifications_digest_label')],
]

export interface ChannelField {
    readonly key: string
    readonly label: StudioMessageKey
    readonly secret?: true
    readonly address?: true
    /** What is said when it is left empty. Absent for a field that may be. */
    readonly required?: StudioMessageKey
}

export interface ChannelKind {
    readonly label: StudioMessageKey
    readonly fields: readonly ChannelField[]
}

/** The channels the app knows how to set up. The server says which ones it has. */
export const channelKinds: Readonly<Record<string, ChannelKind>> = {
    email: { label: studioKey('personal_notifications_channel_email'), fields: [] },
    ntfy: {
        label: studioKey('personal_notifications_channel_ntfy_label'),
        fields: [
            {
                key: 'serverUrl',
                label: studioKey('personal_notifications_ntfy_server'),
                address: true,
            },
            {
                key: 'topic',
                label: studioKey('personal_notifications_ntfy_topic_label'),
                required: studioKey('personal_notifications_ntfy_topic_required'),
            },
            {
                key: 'secret',
                label: studioKey('personal_notifications_ntfy_token_optional'),
                secret: true,
            },
        ],
    },
    telegram: {
        label: studioKey('personal_notifications_channel_telegram'),
        fields: [
            {
                key: 'secret',
                label: studioKey('personal_notifications_telegram_token'),
                secret: true,
                required: studioKey('personal_notifications_telegram_token_required'),
            },
            {
                key: 'chatId',
                label: studioKey('personal_notifications_telegram_chat_label'),
                required: studioKey('personal_notifications_telegram_chat_required'),
            },
        ],
    },
    mobile: { label: studioKey('personal_notifications_channel_mobile_label'), fields: [] },
}

/** Where a channel leads: the topic of a server, or a chat. Empty when there is nothing to say. */
export function channelPlace(channel: string, configuration: Readonly<Record<string, string>>) {
    if (channel === 'telegram') return configuration.chatId ?? ''
    if (channel !== 'ntfy') return ''
    const { serverUrl = '', topic = '' } = configuration
    const host = /^https?:\/\/([^/]+)/iu.exec(serverUrl)?.[1] ?? serverUrl
    return topic === '' ? host : `${host} / ${topic}`
}

/** The channels that can carry an alert now, the only ones an event can be sent to. */
export const readyChannels = ({ channels, email }: Pick<PersonalSettings, 'channels' | 'email'>) =>
    channels.filter(
        ({ channel, configured }) => configured && (channel !== emailChannelId || email.available)
    )

export const isEnabled = (
    preferences: Preferences,
    eventKind: PersonalEventKind,
    channel: string
): boolean =>
    preferences.find(one => one.eventKind === eventKind && one.channel === channel)?.enabled ??
    false

/** One event on one channel, turned on or off. */
export const withPreference = (
    preferences: Preferences,
    eventKind: PersonalEventKind,
    channel: string,
    enabled: boolean
): Preferences => [
    ...preferences.filter(one => one.eventKind !== eventKind || one.channel !== channel),
    { eventKind, channel, enabled },
]

/** What an incomplete setup leaves empty. A token already kept counts as given. */
export function missingFields(
    { fields }: ChannelKind,
    values: Readonly<Record<string, string>>,
    secretSet: boolean
): Readonly<Record<string, StudioMessageKey>> {
    return Object.fromEntries(
        fields.flatMap(({ key, required, secret }) =>
            required === undefined ||
            (values[key] ?? '').trim() !== '' ||
            (secret === true && secretSet)
                ? []
                : [[key, required] as const]
        )
    )
}

/** What the server takes: the fields, and the token apart, only when a new one was typed. */
export function channelInput(
    { fields }: ChannelKind,
    values: Readonly<Record<string, string>>
): { readonly configuration: Readonly<Record<string, string>>; readonly secret?: string } {
    const secret = fields.find(field => field.secret === true)
    const typed = secret === undefined ? '' : (values[secret.key] ?? '')
    return {
        configuration: Object.fromEntries(
            fields
                .filter(field => field.secret !== true)
                .map(({ key }) => [key, values[key] ?? ''] as const)
        ),
        ...(typed === '' ? {} : { secret: typed }),
    }
}

export const alertRefusal = (error: unknown): StudioMessageKey =>
    error instanceof MobileApiError && error.code === 'notification_test_failed'
        ? studioKey('personal_notifications_test_failed')
        : refusalWord(error)

const settings = (client: PostdotClient) => routesOf<Routes>(client).user['notification-settings']

export async function readPersonalSettings(client: PostdotClient): Promise<PersonalSettings> {
    return read(await settings(client).get())
}

export async function setPreference(client: PostdotClient, preference: Preferences[number]) {
    settled(await settings(client).preferences.patch(preference))
}

export async function saveAlertChannel(
    client: PostdotClient,
    channel: string,
    input: ReturnType<typeof channelInput>
) {
    settled(await settings(client).channels({ channel }).put(input))
}

export async function removeAlertChannel(client: PostdotClient, channel: string) {
    settled(await settings(client).channels({ channel }).delete())
}

/** Without values, the test goes through the setup already kept. */
export async function testAlertChannel(
    client: PostdotClient,
    channel: string,
    input: Partial<ReturnType<typeof channelInput>> = {}
) {
    settled(await settings(client).channels({ channel }).test.post(input))
}

/** Sends the digest as it would arrive, and gives the name of the project it is about. */
export async function previewDigest(
    client: PostdotClient,
    channel: string,
    projectId: string | null
): Promise<string> {
    const answer = await settings(client)
        .channels({ channel })
        ['digest-preview'].post(projectId === null ? {} : { projectId })
    return read(answer).projectName
}

export async function setDigestSchedule(
    client: PostdotClient,
    { weekday, hour, timeZone }: DigestSchedule
) {
    settled(await settings(client).digest.patch({ weekday, hour, timeZone }))
}

interface NoticeWords {
    readonly label: StudioMessageKey
    readonly hint?: StudioMessageKey
}

/** What the list inside Postdot can keep or leave out. */
export const noticeWords: Readonly<Record<string, NoticeWords>> = {
    publication_published: {
        label: studioKey('notification_published_preference'),
        hint: studioKey('notification_published_preference_description'),
    },
    publication_failed: {
        label: studioKey('notification_failed_preference'),
        hint: studioKey('notification_failed_preference_description'),
    },
    publication_ambiguous: {
        label: studioKey('notification_ambiguous_preference'),
        hint: studioKey('notification_ambiguous_preference_description'),
    },
    webhook_paused: {
        label: studioKey('notification_webhook_paused_preference'),
        hint: studioKey('notification_webhook_paused_preference_description'),
    },
    approval_waiting: {
        label: studioKey('notification_approval_preference'),
        hint: studioKey('notification_approval_preference_description'),
    },
    manual_due: {
        label: studioKey('notification_manual_due_preference'),
        hint: studioKey('notification_manual_due_preference_description'),
    },
    client_review_decided: {
        label: studioKey('notification_client_review_preference'),
        hint: studioKey('notification_client_review_preference_description'),
    },
    post_comment_mention: {
        label: studioKey('personal_notifications_event_post_comment_mention'),
    },
    connection_needs_attention: { label: studioKey('personal_notifications_event_connection') },
    post_assigned: { label: studioKey('personal_notifications_event_post_assigned_label') },
}

export async function listInAppNotices(client: PostdotClient): Promise<readonly InAppNotice[]> {
    return read(await routesOf<Routes>(client)['notification-preferences'].get()).preferences
}

export async function setInAppNotice(client: PostdotClient, { kind, inAppEnabled }: InAppNotice) {
    const preference = routesOf<Routes>(client)['notification-preferences']({ kind })
    settled(await preference.patch({ inAppEnabled }))
}

const emailAlerts = (client: PostdotClient, projectId: string) =>
    routesOf<Routes>(client).projects({ projectId })['email-alerts']

export async function readEmailAlerts(client: PostdotClient, projectId: string) {
    return read(await emailAlerts(client, projectId).get())
}

export async function setEmailAlerts(client: PostdotClient, projectId: string, enabled: boolean) {
    return read(await emailAlerts(client, projectId).patch({ enabled }))
}
