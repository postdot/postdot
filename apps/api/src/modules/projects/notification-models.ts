import { Type, type Static } from 'typebox'

/** The kinds a person can turn off. */
export const notificationPreferenceKindSchema = Type.Union([
    Type.Literal('publication_published'),
    Type.Literal('publication_failed'),
    Type.Literal('webhook_paused'),
    Type.Literal('publication_ambiguous'),
    Type.Literal('approval_waiting'),
    Type.Literal('manual_due'),
    Type.Literal('connection_needs_attention'),
    Type.Literal('client_review_decided'),
    Type.Literal('post_comment_mention'),
    Type.Literal('post_assigned'),
])

/** Every kind an inbox can hold, with those about the installation itself. */
export const notificationKindSchema = Type.Union([
    ...notificationPreferenceKindSchema.anyOf,
    Type.Literal('backup_failed'),
])

export const notificationContextSchema = Type.Object({
    postId: Type.String(),
    postTitle: Type.String(),
    sourceExcerpt: Type.Union([Type.String(), Type.Null()]),
    mediaCount: Type.Integer({ minimum: 0 }),
    canRetry: Type.Boolean(),
    channel: Type.Object({
        id: Type.String(),
        name: Type.String(),
        imageUrl: Type.Union([Type.String(), Type.Null()]),
        profileId: Type.Optional(Type.String()),
    }),
    projectId: Type.String(),
    projectName: Type.String(),
    scheduledAt: Type.Union([Type.Integer(), Type.Null()]),
    // Optional on the wire: producers and clients from before this field stay valid.
    state: Type.Optional(Type.String()),
})

export const notificationSchema = Type.Object({
    context: Type.Optional(Type.Union([notificationContextSchema, Type.Null()])),
    id: Type.String({ minLength: 1 }),
    projectId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    sourceEventId: Type.String({ minLength: 1 }),
    kind: notificationKindSchema,
    severity: Type.Union([Type.Literal('success'), Type.Literal('warning'), Type.Literal('error')]),
    subject: Type.Object({
        type: Type.String({ minLength: 1 }),
        id: Type.String({ minLength: 1 }),
    }),
    title: Type.String({ minLength: 1 }),
    body: Type.String({ minLength: 1 }),
    readAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    archivedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
})

export const notificationInboxSchema = Type.Object({
    notifications: Type.Array(notificationSchema),
    unreadCount: Type.Integer({ minimum: 0 }),
    totalUnreadCount: Type.Integer({ minimum: 0 }),
    nextCursor: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
})

export const notificationInboxQuery = Type.Object({
    projectId: Type.Optional(Type.String({ minLength: 1 })),
    before: Type.Optional(Type.String({ minLength: 1, maxLength: 1_024 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    view: Type.Optional(Type.Union([Type.Literal('active'), Type.Literal('all')])),
})

export const notificationPreferenceSchema = Type.Object({
    kind: notificationPreferenceKindSchema,
    inAppEnabled: Type.Boolean(),
})

export const updateNotificationPreferenceBody = Type.Object({
    inAppEnabled: Type.Boolean(),
})

export const notificationParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    notificationId: Type.String({ minLength: 1 }),
})

export const userNotificationParams = Type.Object({
    notificationId: Type.String({ minLength: 1 }),
})

export const notificationPreferenceParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    kind: notificationPreferenceKindSchema,
})

export const userNotificationPreferenceParams = Type.Object({
    kind: notificationPreferenceKindSchema,
})

export type NotificationContextResponse = Static<typeof notificationContextSchema>
export type NotificationResponse = Static<typeof notificationSchema>
export type NotificationInboxResponse = Static<typeof notificationInboxSchema>
export type NotificationPreferenceResponse = Static<typeof notificationPreferenceSchema>

export const emailAlertPreferenceSchema = Type.Object({
    lastDeliveryState: Type.Union([
        Type.Literal('pending'),
        Type.Literal('running'),
        Type.Literal('delivered'),
        Type.Literal('failed'),
        Type.Literal('ambiguous'),
        Type.Null(),
    ]),
    enabled: Type.Boolean(),
    available: Type.Boolean(),
    email: Type.Union([Type.String(), Type.Null()]),
    verified: Type.Boolean(),
})
export type EmailAlertPreferenceResponse = Static<typeof emailAlertPreferenceSchema>
