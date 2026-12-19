import { DomainInvariantError, type UserNotification } from '@postdot/core'
import { createWeeklyDigestSchedule, nextWeeklyDigestInstant } from '@postdot/core'
import {
    mobilePushChannelId,
    type NotificationStore,
    type NotificationEmailStore,
    type PersonalNotificationStore,
    type PushDevice,
    type PushDeviceStore,
    type WeeklyDigestStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { sessionSecurity } from '../../plugins/auth'
import type { PersonalChannelAdapter } from '../notifications/channels/adapter'
import {
    PersonalNotificationTestError,
    type PersonalNotificationSender,
} from '../notifications/personal-sender'
import { errorResponse, projectParams } from './models'
import {
    emailAlertPreferenceSchema,
    notificationInboxSchema,
    notificationInboxQuery,
    notificationParams,
    notificationPreferenceParams,
    notificationPreferenceSchema,
    notificationSchema,
    userNotificationParams,
    userNotificationPreferenceParams,
    updateNotificationPreferenceBody,
} from './notification-models'
import type { AuthenticatedElysia } from './types'

/** The member's digest settings, with the next instant their schedule fires. */
async function digestSettings(
    options: PersonalNotificationRoutesOptions,
    userId: string
): Promise<{
    schedule: { weekday: number; hour: number; timeZone: string }
    chosen: boolean
    nextRunAt: number
}> {
    const settings = await options.digest!.getSettings(userId)
    return {
        schedule: settings.schedule,
        chosen: settings.chosen,
        nextRunAt: nextWeeklyDigestInstant(Date.now(), settings.schedule),
    }
}

const humanOnlyResponse = {
    error: {
        code: 'forbidden',
        message: 'Human authentication is required to manage notifications',
    },
} as const
const notFoundResponse = {
    error: { code: 'not_found', message: 'Project or notification not found' },
} as const
const globalNotFoundResponse = {
    error: { code: 'not_found', message: 'Notification not found' },
} as const

export interface PersonalNotificationRoutesOptions {
    readonly store: PersonalNotificationStore
    /** The weekly digest: settings, preview and the next run it reports. */
    readonly digest?: WeeklyDigestStore
    /** Replans the digest after the member changes their day, hour or zone. */
    readonly refreshDigestSchedule?: () => void
    readonly sender?: PersonalNotificationSender
    readonly adapters?: ReadonlyMap<string, PersonalChannelAdapter>
    readonly emailChannelId: string
    readonly emailAvailable: boolean | (() => boolean)
    /** Mobile push devices (ADR-115); absent hides the mobile channel. */
    readonly pushDevices?: PushDeviceStore
    /** Instance-admin check for push key rotation (ADR-115 review L4). */
    readonly isInstanceAdmin?: (userId: string) => Promise<boolean>
}

const pushDeviceSchema = Type.Object({
    id: Type.String(),
    platform: Type.Union([Type.Literal('android'), Type.Literal('ios')]),
    publicKey: Type.String(),
    createdAt: Type.Number(),
    updatedAt: Type.Number(),
    lastSeenAt: Type.Number(),
})
const registerPushDeviceBody = Type.Object({
    platform: Type.Union([Type.Literal('android'), Type.Literal('ios')]),
    deviceToken: Type.String({ minLength: 1, maxLength: 512 }),
    publicKey: Type.String({ minLength: 1, maxLength: 256 }),
})

const personalChannelSchema = Type.String({ minLength: 1, maxLength: 64 })
const personalEventKindSchema = Type.Union([
    Type.Literal('approval_waiting'),
    Type.Literal('publication_failed'),
    Type.Literal('manual_due'),
    Type.Literal('connection_needs_attention'),
    Type.Literal('client_review_decided'),
    Type.Literal('post_comment_mention'),
    Type.Literal('post_assigned'),
    Type.Literal('weekly_digest'),
])
const personalPreferenceSchema = Type.Object({
    eventKind: personalEventKindSchema,
    channel: personalChannelSchema,
    enabled: Type.Boolean(),
})
const personalChannelSettingsSchema = Type.Object({
    channel: personalChannelSchema,
    configured: Type.Boolean(),
    configuration: Type.Record(Type.String(), Type.String()),
    secretSet: Type.Boolean(),
    lastDeliveryState: Type.Union([
        Type.Literal('pending'),
        Type.Literal('running'),
        Type.Literal('delivered'),
        Type.Literal('failed'),
        Type.Literal('ambiguous'),
        Type.Null(),
    ]),
})
const weeklyDigestScheduleSchema = Type.Object({
    weekday: Type.Integer({ minimum: 0, maximum: 6 }),
    hour: Type.Integer({ minimum: 0, maximum: 23 }),
    timeZone: Type.String({ minLength: 1, maxLength: 100 }),
})
const weeklyDigestSettingsSchema = Type.Object({
    schedule: weeklyDigestScheduleSchema,
    /** The member chose the day and hour; otherwise the documented default applies. */
    chosen: Type.Boolean(),
    /** The next instant this schedule fires, in epoch milliseconds. */
    nextRunAt: Type.Number(),
})
const personalSettingsSchema = Type.Object({
    preferences: Type.Array(personalPreferenceSchema),
    channels: Type.Array(personalChannelSettingsSchema),
    email: Type.Object({
        address: Type.Union([Type.String(), Type.Null()]),
        verified: Type.Boolean(),
        available: Type.Boolean(),
    }),
    language: Type.Union([Type.String(), Type.Null()]),
    /** Absent when this installation offers no weekly digest. */
    digest: Type.Optional(weeklyDigestSettingsSchema),
})
const personalChannelConfigBody = Type.Object({
    configuration: Type.Record(Type.String(), Type.String()),
    secret: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
})
const personalChannelTestBody = Type.Object({
    configuration: Type.Optional(Type.Record(Type.String(), Type.String())),
    secret: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
})

export function registerNotificationRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    notifications: NotificationStore,
    emailAlerts?: { store: NotificationEmailStore; available: boolean | (() => boolean) },
    personalNotifications?: PersonalNotificationRoutesOptions
) {
    async function withPublicationContexts(items: readonly UserNotification[], userId: string) {
        const contexts = await notifications.publicationContexts(
            userId,
            items.map(item => item.id)
        )
        return items.map(item => ({
            ...toNotificationResponse(item),
            context: contexts.get(item.id) ?? null,
        }))
    }
    const available = () =>
        typeof emailAlerts?.available === 'function'
            ? emailAlerts.available()
            : (emailAlerts?.available ?? false)
    return (
        app
            .get(
                '/api/projects/:projectId/email-alerts',
                {
                    auth: true,
                    params: projectParams,
                    response: {
                        200: emailAlertPreferenceSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'getProjectEmailAlerts',
                        summary: 'Read personal project email alerts',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ authMethod, params, user, status }) => {
                    if (authMethod !== 'session') return status(403, humanOnlyResponse)
                    const preference = await emailAlerts?.store.preferences(
                        params.projectId,
                        user.id
                    )
                    if (emailAlerts && preference === null) return status(404, notFoundResponse)
                    return {
                        ...(preference ?? {
                            enabled: false,
                            email: null,
                            verified: false,
                            lastDeliveryState: null,
                        }),
                        available: available(),
                    }
                }
            )
            .patch(
                '/api/projects/:projectId/email-alerts',
                {
                    auth: true,
                    params: projectParams,
                    body: Type.Object({ enabled: Type.Boolean() }),
                    response: {
                        200: emailAlertPreferenceSchema,
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'setProjectEmailAlerts',
                        summary: 'Enable or disable personal project email alerts',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ authMethod, params, user, body, status }) => {
                    if (authMethod !== 'session') return status(403, humanOnlyResponse)
                    if (!emailAlerts || (body.enabled && !available()))
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: 'Email delivery is not configured',
                            },
                        })
                    const current = await emailAlerts.store.preferences(params.projectId, user.id)
                    if (current === null) return status(404, notFoundResponse)
                    if (body.enabled && !current.verified)
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: 'A verified account email is required',
                            },
                        })
                    const preference = (await emailAlerts.store.setEnabled(
                        params.projectId,
                        user.id,
                        body.enabled
                    ))!
                    return { ...preference, available: available() }
                }
            )
            // The inbox and its in-app preferences serve a person and a key alike: the key's
            // owner is the recipient, so a key sees only its owner's notices. A key limited to
            // some projects is refused the personal inbox by the capability map and uses the
            // project-qualified routes below; the project mail alert above stays a person's own.
            .get(
                '/api/notifications',
                {
                    auth: true,
                    query: notificationInboxQuery,
                    response: {
                        200: notificationInboxSchema,
                        401: errorResponse,
                        403: errorResponse,
                    },
                    detail: {
                        operationId: 'listUserNotifications',
                        summary: 'List the signed-in user notification inbox',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ query, user }) => {
                    const projectId = query.projectId ?? null
                    const page = await notifications.listForUser({
                        userId: user.id,
                        projectId,
                        before: query.before,
                        limit: query.limit,
                        includeArchived: query.view === 'all',
                    })
                    return {
                        notifications: await withPublicationContexts(page.items, user.id),
                        unreadCount: await notifications.countUnreadForUser(user.id, projectId),
                        totalUnreadCount: await notifications.countUnreadForUser(user.id),
                        nextCursor: page.nextCursor,
                    }
                }
            )
            .post(
                '/api/notifications/:notificationId/read',
                {
                    auth: true,
                    params: userNotificationParams,
                    response: {
                        200: notificationSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'markUserNotificationRead',
                        summary: 'Mark a user notification as read',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user }) => {
                    const notification = await notifications.markReadForUser(
                        params.notificationId,
                        user.id
                    )
                    return notification === null
                        ? status(404, globalNotFoundResponse)
                        : toNotificationResponse(notification)
                }
            )
            .post(
                '/api/notifications/:notificationId/archive',
                {
                    auth: true,
                    params: userNotificationParams,
                    response: {
                        200: notificationSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'archiveUserNotification',
                        summary: 'Archive a user notification',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user }) => {
                    const notification = await notifications.archiveForUser(
                        params.notificationId,
                        user.id
                    )
                    return notification === null
                        ? status(404, globalNotFoundResponse)
                        : toNotificationResponse(notification)
                }
            )
            .get(
                '/api/notification-preferences',
                {
                    auth: true,
                    response: {
                        200: Type.Object({ preferences: Type.Array(notificationPreferenceSchema) }),
                        401: errorResponse,
                        403: errorResponse,
                    },
                    detail: {
                        operationId: 'listUserNotificationPreferences',
                        summary: 'List signed-in user notification preferences',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ user }) => {
                    return { preferences: [...(await notifications.listUserPreferences(user.id))] }
                }
            )
            .patch(
                '/api/notification-preferences/:kind',
                {
                    auth: true,
                    body: updateNotificationPreferenceBody,
                    params: userNotificationPreferenceParams,
                    response: {
                        200: notificationPreferenceSchema,
                        401: errorResponse,
                        403: errorResponse,
                    },
                    detail: {
                        operationId: 'updateUserNotificationPreference',
                        summary: 'Update one signed-in user notification preference',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                ({ body, params, user }) => {
                    return notifications.updateUserPreference({
                        userId: user.id,
                        kind: params.kind,
                        inAppEnabled: body.inAppEnabled,
                    })
                }
            )
            .get(
                '/api/projects/:projectId/notifications',
                {
                    auth: true,
                    params: projectParams,
                    query: notificationInboxQuery,
                    response: {
                        200: notificationInboxSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'listProjectNotifications',
                        summary: 'List the current human notification inbox',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, query, status, user }) => {
                    const page = await notifications.list({
                        projectId: params.projectId,
                        subjectId: user.id,
                        before: query.before,
                        limit: query.limit,
                        includeArchived: query.view === 'all',
                    })
                    const unreadCount = await notifications.countUnread(params.projectId, user.id)
                    if (page === null || unreadCount === null) return status(404, notFoundResponse)
                    return {
                        notifications: await withPublicationContexts(page.items, user.id),
                        unreadCount,
                        totalUnreadCount: await notifications.countUnreadForUser(user.id),
                        nextCursor: page.nextCursor,
                    }
                }
            )
            .post(
                '/api/projects/:projectId/notifications/:notificationId/read',
                {
                    auth: true,
                    params: notificationParams,
                    response: {
                        200: notificationSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'markProjectNotificationRead',
                        summary: 'Mark a notification as read',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user }) => {
                    const notification = await notifications.markRead(
                        params.projectId,
                        params.notificationId,
                        user.id
                    )
                    return notification === null
                        ? status(404, notFoundResponse)
                        : toNotificationResponse(notification)
                }
            )
            .post(
                '/api/projects/:projectId/notifications/:notificationId/archive',
                {
                    auth: true,
                    params: notificationParams,
                    response: {
                        200: notificationSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'archiveProjectNotification',
                        summary: 'Archive a notification',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user }) => {
                    const notification = await notifications.archive(
                        params.projectId,
                        params.notificationId,
                        user.id
                    )
                    return notification === null
                        ? status(404, notFoundResponse)
                        : toNotificationResponse(notification)
                }
            )
            .get(
                '/api/projects/:projectId/notification-preferences',
                {
                    auth: true,
                    params: projectParams,
                    response: {
                        200: Type.Object({ preferences: Type.Array(notificationPreferenceSchema) }),
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'listProjectNotificationPreferences',
                        summary: 'List the current human notification preferences',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user }) => {
                    const preferences = await notifications.listPreferences(
                        params.projectId,
                        user.id
                    )
                    return preferences === null
                        ? status(404, notFoundResponse)
                        : { preferences: [...preferences] }
                }
            )
            .patch(
                '/api/projects/:projectId/notification-preferences/:kind',
                {
                    auth: true,
                    body: updateNotificationPreferenceBody,
                    params: notificationPreferenceParams,
                    response: {
                        200: notificationPreferenceSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'updateProjectNotificationPreference',
                        summary: 'Update one notification preference',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, params, status, user }) => {
                    const preference = await notifications.updatePreference({
                        projectId: params.projectId,
                        subjectId: user.id,
                        kind: params.kind,
                        inAppEnabled: body.inAppEnabled,
                    })
                    return preference === null ? status(404, notFoundResponse) : preference
                }
            )
            .get(
                '/api/user/notification-settings',
                {
                    auth: true,
                    response: {
                        200: personalSettingsSchema,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'getPersonalNotificationSettings',
                        summary: 'Read the signed-in user personal notification settings',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ user, status, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    const settings = await personalNotifications.store.getSettings(user.id)
                    // The Mobile app column appears only with a registered device
                    // (ADR-115): without one there is nothing to toggle.
                    const channels =
                        personalNotifications.pushDevices === undefined
                            ? settings.channels.filter(
                                  channel => channel.channel !== mobilePushChannelId
                              )
                            : (await personalNotifications.pushDevices.hasDevices(user.id))
                              ? settings.channels
                              : settings.channels.filter(
                                    channel => channel.channel !== mobilePushChannelId
                                )
                    return {
                        preferences: settings.preferences.map(preference => ({ ...preference })),
                        channels: channels.map(channel => ({
                            ...channel,
                            configuration: { ...channel.configuration },
                        })),
                        email: {
                            ...settings.email,
                            available: personalEmailAvailable(personalNotifications),
                        },
                        language: settings.language,
                        ...(personalNotifications.digest === undefined
                            ? {}
                            : { digest: await digestSettings(personalNotifications, user.id) }),
                    }
                }
            )
            .patch(
                '/api/user/notification-settings/preferences',
                {
                    auth: true,
                    body: Type.Object({
                        eventKind: personalEventKindSchema,
                        channel: personalChannelSchema,
                        enabled: Type.Boolean(),
                    }),
                    response: {
                        200: personalPreferenceSchema,
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'updatePersonalNotificationPreference',
                        summary: 'Set one personal notification preference',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    try {
                        return await personalNotifications.store.setPreference(
                            user.id,
                            body.eventKind,
                            body.channel,
                            body.enabled
                        )
                    } catch (error) {
                        personalError(error)
                    }
                }
            )
            .patch(
                '/api/user/notification-settings/digest',
                {
                    auth: true,
                    body: weeklyDigestScheduleSchema,
                    response: {
                        200: weeklyDigestSettingsSchema,
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'setWeeklyDigestSchedule',
                        summary: 'Choose the weekday and hour of the weekly digest',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications?.digest === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    try {
                        const schedule = createWeeklyDigestSchedule(body)
                        const settings = await personalNotifications.digest.setSchedule(
                            user.id,
                            schedule
                        )
                        personalNotifications.refreshDigestSchedule?.()
                        return {
                            schedule: settings.schedule,
                            chosen: settings.chosen,
                            nextRunAt: nextWeeklyDigestInstant(Date.now(), settings.schedule),
                        }
                    } catch (error) {
                        personalError(error)
                    }
                }
            )
            .post(
                '/api/user/notification-settings/channels/:channel/digest-preview',
                {
                    auth: true,
                    body: Type.Object({
                        projectId: Type.Optional(Type.String({ maxLength: 200 })),
                    }),
                    params: Type.Object({ channel: personalChannelSchema }),
                    response: {
                        200: Type.Object({
                            ok: Type.Literal(true),
                            projectId: Type.String(),
                            projectName: Type.String(),
                        }),
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'previewWeeklyDigest',
                        summary: 'Send one weekly digest to a channel now',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, params, status, user, authMethod, apiKeyProjectIds }) => {
                    if (
                        personalNotifications?.sender === undefined ||
                        personalNotifications.digest === undefined
                    )
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    try {
                        const preview = await personalNotifications.sender.sendDigestPreview(
                            user.id,
                            params.channel,
                            body.projectId === undefined ? {} : { projectId: body.projectId }
                        )
                        return { ok: true as const, ...preview }
                    } catch (error) {
                        personalError(error)
                    }
                }
            )
            .patch(
                '/api/user/notification-settings/language',
                {
                    auth: true,
                    body: Type.Object({
                        language: Type.Union([Type.String({ maxLength: 35 }), Type.Null()]),
                    }),
                    response: {
                        200: Type.Object({ language: Type.Union([Type.String(), Type.Null()]) }),
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'setPersonalAccountLanguage',
                        summary: 'Store the interface language used to render personal alerts',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    try {
                        await personalNotifications.store.setUserLanguage(user.id, body.language)
                        return {
                            language: await personalNotifications.store.resolveUserLanguage(
                                user.id
                            ),
                        }
                    } catch (error) {
                        personalError(error)
                    }
                }
            )
            .put(
                '/api/user/notification-settings/channels/:channel',
                {
                    auth: true,
                    body: personalChannelConfigBody,
                    params: Type.Object({ channel: personalChannelSchema }),
                    response: {
                        200: personalChannelSettingsSchema,
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'setPersonalNotificationChannel',
                        summary: 'Save one personal notification channel setup',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, params, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    if (params.channel === personalNotifications.emailChannelId) {
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: 'This channel follows your account email address',
                            },
                        })
                    }
                    try {
                        const adapter = personalNotifications.adapters?.get(params.channel)
                        const configuration =
                            adapter === undefined
                                ? body.configuration
                                : adapter.validateConfiguration(body.configuration)
                        let secret = body.secret
                        if (adapter !== undefined && body.secret === undefined) {
                            const stored = await personalNotifications.store.getStoredConfiguration(
                                user.id,
                                params.channel
                            )
                            if (
                                stored !== null &&
                                adapter.secretScope(configuration) !== adapter.secretScope(stored)
                            ) {
                                secret = null
                            } else if (adapter.secretRequired && stored === null) {
                                throw new DomainInvariantError(
                                    'invalid_input',
                                    'This channel needs its secret',
                                    { field: 'secret' }
                                )
                            }
                        }
                        return await personalNotifications.store.setChannelConfig(
                            user.id,
                            params.channel,
                            {
                                configuration,
                                ...(secret === undefined ? {} : { secret }),
                            }
                        )
                    } catch (error) {
                        personalError(error)
                    }
                }
            )
            .delete(
                '/api/user/notification-settings/channels/:channel',
                {
                    auth: true,
                    params: Type.Object({ channel: personalChannelSchema }),
                    response: {
                        200: Type.Object({ ok: Type.Literal(true) }),
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'clearPersonalNotificationChannel',
                        summary: 'Remove one personal notification channel setup',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    if (params.channel === personalNotifications.emailChannelId) {
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: 'This channel follows your account email address',
                            },
                        })
                    }
                    await personalNotifications.store.clearChannelConfig(user.id, params.channel)
                    return { ok: true as const }
                }
            )
            .post(
                '/api/user/notification-settings/channels/:channel/test',
                {
                    auth: true,
                    body: personalChannelTestBody,
                    params: Type.Object({ channel: personalChannelSchema }),
                    response: {
                        200: Type.Object({ ok: Type.Literal(true) }),
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'testPersonalNotificationChannel',
                        summary: 'Send a test message to a personal notification channel',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, params, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications === undefined)
                        return status(404, globalNotFoundResponse)
                    if (personalKeyRefused(authMethod, apiKeyProjectIds))
                        return status(403, personalRefusedResponse)
                    if (personalNotifications.sender === undefined) {
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: 'Notification delivery is not configured',
                            },
                        })
                    }
                    try {
                        await personalNotifications.sender.sendTest(user.id, params.channel, {
                            ...(body.configuration === undefined
                                ? {}
                                : { configuration: body.configuration }),
                            ...(body.secret === undefined ? {} : { secret: body.secret }),
                        })
                        return { ok: true as const }
                    } catch (error) {
                        if (error instanceof PersonalNotificationTestError) {
                            return status(400, {
                                error: {
                                    code: 'notification_test_failed',
                                    message: error.message,
                                    ...(error.field === null ? {} : { field: error.field }),
                                },
                            })
                        }
                        personalError(error)
                    }
                }
            )
            .get(
                '/api/user/push-devices',
                {
                    auth: true,
                    response: {
                        200: Type.Object({ devices: Type.Array(pushDeviceSchema) }),
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'listPushDevices',
                        summary: 'List the signed-in user mobile push devices',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications?.pushDevices === undefined) {
                        return status(404, globalNotFoundResponse)
                    }
                    if (personalKeyRefused(authMethod, apiKeyProjectIds)) {
                        return status(403, personalRefusedResponse)
                    }
                    const devices = await personalNotifications.pushDevices.listDevices(user.id)
                    return { devices: devices.map(toPushDeviceResponse) }
                }
            )
            .post(
                '/api/user/push-devices',
                {
                    auth: true,
                    body: registerPushDeviceBody,
                    response: {
                        201: pushDeviceSchema,
                        400: errorResponse,
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'registerPushDevice',
                        summary: 'Register one mobile push device for encrypted alerts',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ body, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications?.pushDevices === undefined) {
                        return status(404, globalNotFoundResponse)
                    }
                    if (personalKeyRefused(authMethod, apiKeyProjectIds)) {
                        return status(403, personalRefusedResponse)
                    }
                    try {
                        const device = await personalNotifications.pushDevices.registerDevice(
                            user.id,
                            body
                        )
                        return status(201, toPushDeviceResponse(device))
                    } catch (error) {
                        personalError(error)
                    }
                }
            )
            .delete(
                '/api/user/push-devices/:deviceId',
                {
                    auth: true,
                    params: Type.Object({
                        deviceId: Type.String({ minLength: 1, maxLength: 128 }),
                    }),
                    response: {
                        200: Type.Object({ ok: Type.Literal(true) }),
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                    },
                    detail: {
                        operationId: 'removePushDevice',
                        summary: 'Remove one mobile push device',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ params, status, user, authMethod, apiKeyProjectIds }) => {
                    if (personalNotifications?.pushDevices === undefined) {
                        return status(404, globalNotFoundResponse)
                    }
                    if (personalKeyRefused(authMethod, apiKeyProjectIds)) {
                        return status(403, personalRefusedResponse)
                    }
                    const removed = await personalNotifications.pushDevices.removeDevice(
                        user.id,
                        params.deviceId
                    )
                    return removed ? { ok: true as const } : status(404, globalNotFoundResponse)
                }
            )
            .post(
                '/api/instance/push-identity/rotate',
                {
                    auth: true,
                    response: {
                        200: Type.Object({ rotated: Type.Literal(true) }),
                        401: errorResponse,
                        403: errorResponse,
                        404: errorResponse,
                        502: errorResponse,
                    },
                    detail: {
                        operationId: 'rotatePushInstallationKey',
                        summary: 'Rotate the installation push signing key at the relay',
                        tags: ['Notifications'],
                        security: sessionSecurity,
                    },
                },
                async ({ status, user }) => {
                    if (
                        personalNotifications?.isInstanceAdmin === undefined ||
                        personalNotifications.sender === undefined
                    ) {
                        return status(404, globalNotFoundResponse)
                    }
                    if (!(await personalNotifications.isInstanceAdmin(user.id))) {
                        return status(403, pushRotationForbiddenResponse)
                    }
                    const rotated =
                        await personalNotifications.sender.rotateMobileInstallationIdentity()
                    return rotated
                        ? { rotated: true as const }
                        : status(502, pushRotationRefusedResponse)
                }
            )
    )
}

const pushRotationRefusedResponse = {
    error: {
        code: 'push_rotation_refused',
        message: 'The push relay refused the rotated installation key',
    },
} as const
const pushRotationForbiddenResponse = {
    error: {
        code: 'forbidden',
        message: 'Only installation administrators can rotate the push installation key',
    },
} as const

function toPushDeviceResponse(device: PushDevice) {
    return {
        id: device.id,
        platform: device.platform,
        publicKey: device.publicKey,
        createdAt: device.createdAt,
        updatedAt: device.updatedAt,
        lastSeenAt: device.lastSeenAt,
    }
}

const personalRefusedResponse = {
    error: {
        code: 'forbidden',
        message: 'Project-restricted API keys cannot manage personal notification settings',
    },
} as const

function personalKeyRefused(
    authMethod: string | undefined,
    apiKeyProjectIds: readonly string[] | null | undefined
): boolean {
    return authMethod === 'user_api_key' && apiKeyProjectIds != null
}

function personalEmailAvailable(options: PersonalNotificationRoutesOptions): boolean {
    return typeof options.emailAvailable === 'function'
        ? options.emailAvailable()
        : options.emailAvailable
}

function personalError(error: unknown): never {
    if (error instanceof PersonalNotificationTestError) {
        throw new DomainInvariantError('invalid_input', error.message)
    }
    throw error
}

function toNotificationResponse(notification: UserNotification) {
    const {
        recipientActorId: _recipientActorId,
        recipientUserId: _recipientUserId,
        ...response
    } = notification
    return response
}
