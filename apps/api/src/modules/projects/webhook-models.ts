import { Type, type Static } from 'typebox'

export const webhookEventTypeSchema = Type.Union([
    Type.Literal('post.created'),
    Type.Literal('post.updated'),
    Type.Literal('post.deleted'),
    Type.Literal('post.restored'),
    Type.Literal('publication.scheduled'),
    Type.Literal('publication.cancelled'),
    Type.Literal('publication.review_requested'),
    Type.Literal('publication.review_decided'),
    Type.Literal('publication.due'),
    Type.Literal('publication.published'),
    Type.Literal('publication.removed'),
    Type.Literal('publication.failed'),
    Type.Literal('publication.needs_review'),
])

export const webhookSubscriptionStateSchema = Type.Union([
    Type.Literal('active'),
    Type.Literal('paused'),
])

export const webhookDeliveryStatusSchema = Type.Union([
    Type.Literal('pending'),
    Type.Literal('retrying'),
    Type.Literal('delivered'),
    Type.Literal('failed'),
])

export const webhookParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    webhookId: Type.String({ minLength: 1 }),
})

export const webhookDeliveryParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    webhookId: Type.String({ minLength: 1 }),
    deliveryId: Type.String({ minLength: 1 }),
})

export const webhookSubscriptionSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1 }),
    events: Type.Array(webhookEventTypeSchema, { minItems: 1 }),
    state: webhookSubscriptionStateSchema,
    pausedReason: Type.Union([Type.String(), Type.Null()]),
    cursorSequence: Type.Integer({ minimum: 0 }),
    secretVersion: Type.Integer({ minimum: 1 }),
    previousSecretExpiresAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdByActorId: Type.String({ minLength: 1 }),
    updatedByActorId: Type.String({ minLength: 1 }),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export const webhookSubscriptionResponseSchema = Type.Object({
    webhook: webhookSubscriptionSchema,
})

export const webhookSubscriptionsResponseSchema = Type.Object({
    webhooks: Type.Array(webhookSubscriptionSchema),
})

export const createdWebhookSubscriptionResponseSchema = Type.Object({
    webhook: webhookSubscriptionSchema,
    secret: Type.String({
        minLength: 1,
        description: 'The signing secret for this webhook. It is returned only once on creation.',
    }),
})

export const rotatedWebhookSecretResponseSchema = Type.Object({
    webhook: webhookSubscriptionSchema,
    secret: Type.String({
        minLength: 1,
        description:
            'The new signing secret for this webhook. It is returned only once on rotation.',
    }),
    previousSecretExpiresAt: Type.Integer({
        minimum: 0,
        description:
            'Unix epoch milliseconds until which the previous signing secret remains valid during the 24-hour rotation window.',
    }),
})

export const webhookDeletedResponseSchema = Type.Object({
    deleted: Type.Literal(true),
})

export const createWebhookBody = Type.Object({
    url: Type.String({
        minLength: 1,
        maxLength: 2048,
        description:
            'Destination HTTPS URL for webhook deliveries. Private, loopback, and link-local ' +
            'destinations are rejected unless explicitly permitted by installation network ' +
            'policy.',
    }),
    events: Type.Array(webhookEventTypeSchema, {
        minItems: 1,
        description: 'Project event types this subscription listens to.',
    }),
})

export const updateWebhookBody = Type.Object(
    {
        url: Type.Optional(
            Type.String({
                minLength: 1,
                maxLength: 2048,
                description:
                    'Replacement destination HTTPS URL validated against installation network ' +
                    'policy.',
            })
        ),
        events: Type.Optional(
            Type.Array(webhookEventTypeSchema, {
                minItems: 1,
                description: 'Replacement list of project event types for this subscription.',
            })
        ),
    },
    { minProperties: 1 }
)

export const pauseWebhookBody = Type.Optional(
    Type.Object({
        reason: Type.Optional(
            Type.Union([
                Type.String({
                    maxLength: 500,
                    description: 'Optional human-readable reason for pausing the subscription.',
                }),
                Type.Null(),
            ])
        ),
    })
)

export const webhookDeliverySchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    subscriptionId: Type.String({ minLength: 1 }),
    eventId: Type.String({ minLength: 1 }),
    eventSequence: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    eventType: Type.String({ minLength: 1 }),
    attemptNumber: Type.Integer({ minimum: 1 }),
    status: webhookDeliveryStatusSchema,
    responseStatus: Type.Union([Type.Integer({ minimum: 100, maximum: 599 }), Type.Null()]),
    durationMs: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    responseExcerpt: Type.Union([Type.String(), Type.Null()]),
    nextAttemptAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    manual: Type.Boolean(),
    createdAt: Type.Integer({ minimum: 0 }),
})

export const webhookDeliveryResponseSchema = Type.Object({
    delivery: webhookDeliverySchema,
})

export const webhookDeliveriesResponseSchema = Type.Object({
    deliveries: Type.Array(webhookDeliverySchema),
})

export const webhookDeliveriesQuery = Type.Object({
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
})

export type WebhookSubscriptionResponse = Static<typeof webhookSubscriptionSchema>
export type CreatedWebhookSubscriptionResponse = Static<
    typeof createdWebhookSubscriptionResponseSchema
>
export type RotatedWebhookSecretResponse = Static<typeof rotatedWebhookSecretResponseSchema>
export type WebhookDeliveryResponse = Static<typeof webhookDeliverySchema>
