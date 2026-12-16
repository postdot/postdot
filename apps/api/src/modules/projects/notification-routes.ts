import { DomainInvariantError, type UserNotification } from '@postdot/core'
import type {
    NotificationStore,
    NotificationEmailStore,
    PersonalChannel,
    PersonalNotificationStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { sessionSecurity } from '../../plugins/auth'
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
    readonly sender?: PersonalNotificationSender
    readonly emailAvailable: boolean | (() => boolean)
}

const personalChannelSchema = Type.Union([
    Type.Literal('email'),
    Type.Literal('ntfy'),
    Type.Literal('telegram'),
])
const personalConfigChannelSchema = Type.Union([Type.Literal('ntfy'), Type.Literal('telegram')])
const personalEventKindSchema = Type.Union([
    Type.Literal('approval_waiting'),
    Type.Literal('publication_failed'),
    Type.Literal('manual_due'),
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
const personalSettingsSchema = Type.Object({
    preferences: Type.Array(personalPreferenceSchema),
    channels: Type.Array(personalChannelSettingsSchema),
    email: Type.Object({
        address: Type.Union([Type.String(), Type.Null()]),
        verified: Type.Boolean(),
        available: Type.Boolean(),
    }),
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
    return app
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
                const preference = await emailAlerts?.store.preferences(params.projectId, user.id)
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
            async ({ authMethod, query, user, status }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            ({ authMethod, body, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, params, query, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ authMethod, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
                const preferences = await notifications.listPreferences(params.projectId, user.id)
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
            async ({ authMethod, body, params, status, user }) => {
                if (authMethod !== 'session') return status(403, humanOnlyResponse)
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
            async ({ user, status }) => {
                if (personalNotifications === undefined) return status(404, globalNotFoundResponse)
                const settings = await personalNotifications.store.getSettings(user.id)
                return {
                    preferences: settings.preferences.map(preference => ({ ...preference })),
                    channels: settings.channels.map(channel => ({
                        ...channel,
                        configuration: { ...channel.configuration },
                    })),
                    email: {
                        ...settings.email,
                        available: personalEmailAvailable(personalNotifications),
                    },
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
            async ({ body, status, user }) => {
                if (personalNotifications === undefined) return status(404, globalNotFoundResponse)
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
        .put(
            '/api/user/notification-settings/channels/:channel',
            {
                auth: true,
                body: personalChannelConfigBody,
                params: Type.Object({ channel: personalConfigChannelSchema }),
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
            async ({ body, params, status, user }) => {
                if (personalNotifications === undefined) return status(404, globalNotFoundResponse)
                try {
                    return await personalNotifications.store.setChannelConfig(
                        user.id,
                        params.channel as PersonalChannel,
                        {
                            configuration: body.configuration,
                            ...(body.secret === undefined ? {} : { secret: body.secret }),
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
                params: Type.Object({ channel: personalConfigChannelSchema }),
                response: {
                    200: Type.Object({ ok: Type.Literal(true) }),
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
            async ({ params, status, user }) => {
                if (personalNotifications === undefined) return status(404, globalNotFoundResponse)
                await personalNotifications.store.clearChannelConfig(
                    user.id,
                    params.channel as PersonalChannel
                )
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
            async ({ body, params, status, user }) => {
                if (personalNotifications === undefined) return status(404, globalNotFoundResponse)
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
                            },
                        })
                    }
                    personalError(error)
                }
            }
        )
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
