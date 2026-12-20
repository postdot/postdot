import {
    createWebhookTestEvent,
    DomainInvariantError,
    mapJournalEventToWebhookEvent,
    webhookTestEventType,
} from '@postdot/core'
import {
    createCustomHttpEndpointAuthorizer,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type CustomHttpEgressOptions,
    type PrivateDestinationRule,
} from '@postdot/custom-http'
import {
    WEBHOOK_URL_MAX_LENGTH,
    type AccessStore,
    type WebhookDelivery,
    type WebhookStore,
    type WebhookSubscription,
} from '@postdot/db'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import {
    invokeWebhookSender,
    redactSecretsFromExcerpt,
    type WebhookEventSender,
} from '../webhooks/runtime'
import { createWebhookHttpSender } from '../webhooks/sender'
import { canAccessProjectRole } from './authorization'
import { errorResponse, projectParams } from './models'
import {
    createWebhookBody,
    createdWebhookSubscriptionResponseSchema,
    pauseWebhookBody,
    rotatedWebhookSecretResponseSchema,
    updateWebhookBody,
    webhookDeletedResponseSchema,
    webhookDeliveriesQuery,
    webhookDeliveriesResponseSchema,
    webhookDeliveryParams,
    webhookDeliveryResponseSchema,
    webhookParams,
    webhookSubscriptionResponseSchema,
    webhookSubscriptionsResponseSchema,
    type WebhookDeliveryResponse,
    type WebhookSubscriptionResponse,
} from './webhook-models'

export interface WebhookRoutesOptions {
    readonly webhooks: WebhookStore
    readonly access: AccessStore
    /**
     * Demo mode (Track B): creating subscriptions and sending test events is
     * refused so a public demo instance cannot be used as an outbound proxy.
     */
    readonly demoMode?: boolean
    readonly privateDestinations?: readonly PrivateDestinationRule[]
    readonly resolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly sender?: WebhookEventSender
    readonly studioOrigin?: string | null
    readonly now?: () => number
    readonly createId?: () => string
}

type WebhookUrlValidationResult =
    | { readonly ok: true; readonly url: string }
    | {
          readonly ok: false
          readonly code:
              | 'invalid_webhook_url'
              | 'network_policy_denied'
              | 'network_resolution_failed'
          readonly message: string
      }

const webhookAdminForbiddenResponse = () =>
    ({
        error: {
            code: 'forbidden',
            message: 'A project owner role is required to manage project webhooks',
        },
    }) as const

const webhookNotFoundResponse = () =>
    ({
        error: {
            code: 'not_found',
            message: 'Webhook subscription not found',
        },
    }) as const

function toWebhookResponse(subscription: WebhookSubscription): WebhookSubscriptionResponse {
    return {
        id: subscription.id,
        projectId: subscription.projectId,
        url: subscription.url,
        events: [...subscription.events],
        state: subscription.state,
        pausedReason: subscription.pausedReason,
        cursorSequence: subscription.cursorSequence,
        secretVersion: subscription.secretVersion,
        previousSecretExpiresAt: subscription.previousSecretExpiresAt,
        createdByActorId: subscription.createdByActorId,
        updatedByActorId: subscription.updatedByActorId,
        createdAt: subscription.createdAt,
        updatedAt: subscription.updatedAt,
    }
}

function toDeliveryResponse(delivery: WebhookDelivery): WebhookDeliveryResponse {
    return {
        id: delivery.id,
        projectId: delivery.projectId,
        subscriptionId: delivery.subscriptionId,
        eventId: delivery.eventId,
        eventSequence: delivery.eventSequence,
        eventType: delivery.eventType,
        attemptNumber: delivery.attemptNumber,
        status: delivery.status,
        responseStatus: delivery.responseStatus,
        durationMs: delivery.durationMs,
        responseExcerpt: delivery.responseExcerpt,
        nextAttemptAt: delivery.nextAttemptAt,
        manual: delivery.manual,
        createdAt: delivery.createdAt,
    }
}

async function authorizeWebhookUrl(
    value: string,
    authorizer: ReturnType<typeof createCustomHttpEndpointAuthorizer>
): Promise<WebhookUrlValidationResult> {
    if (
        typeof value !== 'string' ||
        value.trim() !== value ||
        value.length === 0 ||
        value.length > WEBHOOK_URL_MAX_LENGTH
    ) {
        return {
            ok: false,
            code: 'invalid_webhook_url',
            message: `Webhook URL must be a non-blank URL of at most ${WEBHOOK_URL_MAX_LENGTH} characters`,
        }
    }

    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        return {
            ok: false,
            code: 'invalid_webhook_url',
            message: 'Webhook URL is not a valid URL',
        }
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return {
            ok: false,
            code: 'invalid_webhook_url',
            message: 'Webhook URL must use HTTPS',
        }
    }
    if (parsed.username.length > 0 || parsed.password.length > 0) {
        return {
            ok: false,
            code: 'invalid_webhook_url',
            message: 'Webhook URL must not contain credentials',
        }
    }
    if (parsed.hash.length > 0) {
        return {
            ok: false,
            code: 'invalid_webhook_url',
            message: 'Webhook URL must not contain a fragment',
        }
    }

    try {
        await authorizer.authorize(parsed.origin)
    } catch (error) {
        if (error instanceof CustomHttpPolicyError) {
            return {
                ok: false,
                code: 'network_policy_denied',
                message: error.message,
            }
        }
        if (error instanceof CustomHttpResolutionError) {
            return {
                ok: false,
                code: 'network_resolution_failed',
                message: error.message,
            }
        }
        return {
            ok: false,
            code: 'invalid_webhook_url',
            message: error instanceof Error ? error.message : 'Webhook URL is invalid',
        }
    }

    return { ok: true, url: parsed.toString() }
}

export function registerWebhookRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: WebhookRoutesOptions
) {
    const { webhooks, access } = options
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const authorizer = createCustomHttpEndpointAuthorizer({
        privateDestinations: options.privateDestinations,
        resolveHostname: options.resolveHostname,
    })
    const sender: WebhookEventSender =
        options.sender ??
        createWebhookHttpSender({
            privateDestinations: options.privateDestinations,
            resolveHostname: options.resolveHostname,
            now,
        })

    const routeGroup1 = app
        .get(
            '/api/projects/:projectId/webhooks',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: webhookSubscriptionsResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listWebhooks',
                    summary: 'List webhook subscriptions in a project',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const listed = await webhooks.list(params.projectId, user.id)
                if (listed === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return { webhooks: listed.map(toWebhookResponse) }
            }
        )
        .post(
            '/api/projects/:projectId/webhooks',
            {
                auth: true,
                params: projectParams,
                body: createWebhookBody,
                response: {
                    201: createdWebhookSubscriptionResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createWebhook',
                    summary: 'Create a project webhook subscription',
                    description:
                        'Creates an active webhook subscription starting at the current project journal sequence. The generated signing secret is returned once in the response.',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                if (options.demoMode === true) {
                    return status(403, {
                        error: {
                            code: 'demo_mode_disabled',
                            message: 'Webhooks are disabled in demo mode',
                        },
                    })
                }
                const urlCheck = await authorizeWebhookUrl(body.url, authorizer)
                if (!urlCheck.ok) {
                    return status(400, {
                        error: { code: urlCheck.code, message: urlCheck.message },
                    })
                }
                try {
                    const created = await webhooks.create({
                        projectId: params.projectId,
                        subjectId: user.id,
                        url: urlCheck.url,
                        events: body.events,
                    })
                    if (created === null) {
                        return status(404, {
                            error: { code: 'not_found', message: 'Project not found' },
                        })
                    }
                    return status(201, {
                        webhook: toWebhookResponse(created.subscription),
                        secret: created.secret,
                    })
                } catch (error) {
                    if (error instanceof DomainInvariantError) {
                        return status(400, {
                            error: { code: 'invalid_webhook', message: error.message },
                        })
                    }
                    throw error
                }
            }
        )
        .get(
            '/api/projects/:projectId/webhooks/:webhookId',
            {
                auth: true,
                params: webhookParams,
                response: {
                    200: webhookSubscriptionResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getWebhook',
                    summary: 'Get a project webhook subscription',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const subscription = await webhooks.get(params.projectId, params.webhookId, user.id)
                if (subscription === null) {
                    return status(404, webhookNotFoundResponse())
                }
                return { webhook: toWebhookResponse(subscription) }
            }
        )
        .patch(
            '/api/projects/:projectId/webhooks/:webhookId',
            {
                auth: true,
                params: webhookParams,
                body: updateWebhookBody,
                response: {
                    200: webhookSubscriptionResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'updateWebhook',
                    summary: 'Update a project webhook subscription URL or subscribed events',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                let authorizedUrl: string | undefined
                if (body.url !== undefined) {
                    const urlCheck = await authorizeWebhookUrl(body.url, authorizer)
                    if (!urlCheck.ok) {
                        return status(400, {
                            error: { code: urlCheck.code, message: urlCheck.message },
                        })
                    }
                    authorizedUrl = urlCheck.url
                }
                try {
                    const updated = await webhooks.update({
                        projectId: params.projectId,
                        subscriptionId: params.webhookId,
                        subjectId: user.id,
                        url: authorizedUrl,
                        events: body.events,
                    })
                    if (updated === null) {
                        return status(404, webhookNotFoundResponse())
                    }
                    return { webhook: toWebhookResponse(updated) }
                } catch (error) {
                    if (error instanceof DomainInvariantError) {
                        return status(400, {
                            error: { code: 'invalid_webhook', message: error.message },
                        })
                    }
                    throw error
                }
            }
        )
        .post(
            '/api/projects/:projectId/webhooks/:webhookId/pause',
            {
                auth: true,
                params: webhookParams,
                body: pauseWebhookBody,
                response: {
                    200: webhookSubscriptionResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'pauseWebhook',
                    summary: 'Pause a project webhook subscription',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                try {
                    const paused = await webhooks.pause({
                        projectId: params.projectId,
                        subscriptionId: params.webhookId,
                        subjectId: user.id,
                        reason: body?.reason ?? null,
                    })
                    if (paused === null) {
                        return status(404, webhookNotFoundResponse())
                    }
                    return { webhook: toWebhookResponse(paused) }
                } catch (error) {
                    if (error instanceof DomainInvariantError) {
                        return status(400, {
                            error: { code: 'invalid_webhook', message: error.message },
                        })
                    }
                    throw error
                }
            }
        )
        .post(
            '/api/projects/:projectId/webhooks/:webhookId/resume',
            {
                auth: true,
                params: webhookParams,
                response: {
                    200: webhookSubscriptionResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'resumeWebhook',
                    summary: 'Resume a paused project webhook subscription',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const resumed = await webhooks.resume({
                    projectId: params.projectId,
                    subscriptionId: params.webhookId,
                    subjectId: user.id,
                })
                if (resumed === null) {
                    return status(404, webhookNotFoundResponse())
                }
                return { webhook: toWebhookResponse(resumed) }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .post(
            '/api/projects/:projectId/webhooks/:webhookId/rotate-secret',
            {
                auth: true,
                params: webhookParams,
                response: {
                    200: rotatedWebhookSecretResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'rotateWebhookSecret',
                    summary: 'Rotate a project webhook signing secret',
                    description:
                        'Generates a new signing secret returned once in the response. The previous signing secret remains valid for 24 hours so receivers can transition cleanly.',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const rotated = await webhooks.rotateSecret({
                    projectId: params.projectId,
                    subscriptionId: params.webhookId,
                    subjectId: user.id,
                })
                if (rotated === null) {
                    return status(404, webhookNotFoundResponse())
                }
                return {
                    webhook: toWebhookResponse(rotated.subscription),
                    secret: rotated.secret,
                    previousSecretExpiresAt: rotated.previousSecretExpiresAt,
                }
            }
        )
        .delete(
            '/api/projects/:projectId/webhooks/:webhookId',
            {
                auth: true,
                params: webhookParams,
                response: {
                    200: webhookDeletedResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'deleteWebhook',
                    summary: 'Delete a project webhook subscription',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const deleted = await webhooks.delete(params.projectId, params.webhookId, user.id)
                if (deleted !== true) {
                    return status(404, webhookNotFoundResponse())
                }
                return { deleted: true as const }
            }
        )
        .get(
            '/api/projects/:projectId/webhooks/:webhookId/deliveries',
            {
                auth: true,
                params: webhookParams,
                query: webhookDeliveriesQuery,
                response: {
                    200: webhookDeliveriesResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'listWebhookDeliveries',
                    summary: 'List recent delivery attempts for a project webhook subscription',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, query, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const deliveries = await webhooks.listDeliveries({
                    projectId: params.projectId,
                    subscriptionId: params.webhookId,
                    subjectId: user.id,
                    limit: query.limit,
                })
                if (deliveries === null) {
                    return status(404, webhookNotFoundResponse())
                }
                return { deliveries: deliveries.map(toDeliveryResponse) }
            }
        )
        .post(
            '/api/projects/:projectId/webhooks/:webhookId/test',
            {
                auth: true,
                params: webhookParams,
                response: {
                    200: webhookDeliveryResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'testWebhook',
                    summary: 'Send a synthetic test event to a project webhook subscription',
                    description:
                        'Sends a signed webhook.test event to the subscription URL and records the delivery attempt without advancing the subscription journal cursor.',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const subscription = await webhooks.get(params.projectId, params.webhookId, user.id)
                if (subscription === null) {
                    return status(404, webhookNotFoundResponse())
                }
                const timestampMs = now()
                if (options.demoMode === true) {
                    return status(403, {
                        error: {
                            code: 'demo_mode_disabled',
                            message: 'Webhooks are disabled in demo mode',
                        },
                    })
                }
                const secrets = await webhooks.resolveSigningSecrets(
                    params.projectId,
                    params.webhookId,
                    timestampMs
                )
                if (secrets === null) {
                    return status(404, webhookNotFoundResponse())
                }
                const event = createWebhookTestEvent({
                    id: createId(),
                    projectId: params.projectId,
                    webhookId: params.webhookId,
                    createdAt: timestampMs,
                    studioOrigin: options.studioOrigin,
                })
                const deliveryId = createId()
                const outcome = await invokeWebhookSender(sender, {
                    subscription,
                    deliveryId,
                    event,
                    secret: secrets.current,
                    timestampMs,
                })
                const redactedExcerpt = redactSecretsFromExcerpt(
                    outcome.responseExcerpt,
                    secrets.current,
                    secrets.previous
                )
                const recorded = await webhooks.recordDelivery({
                    deliveryId,
                    projectId: params.projectId,
                    subscriptionId: params.webhookId,
                    eventId: event.id,
                    eventSequence: null,
                    eventType: event.type,
                    attemptNumber: 1,
                    status: outcome.ok ? 'delivered' : 'failed',
                    responseStatus: outcome.responseStatus,
                    durationMs: outcome.durationMs,
                    responseExcerpt: redactedExcerpt,
                    nextAttemptAt: null,
                    manual: true,
                    createdAt: timestampMs,
                })
                if (recorded === null) {
                    return status(404, webhookNotFoundResponse())
                }
                return { delivery: toDeliveryResponse(recorded) }
            }
        )
        .post(
            '/api/projects/:projectId/webhooks/:webhookId/deliveries/:deliveryId/redeliver',
            {
                auth: true,
                params: webhookDeliveryParams,
                response: {
                    200: webhookDeliveryResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'redeliverWebhookEvent',
                    summary: 'Redeliver a recorded project webhook delivery event',
                    description:
                        'Sends the event from an earlier delivery attempt again and records a new delivery row without moving the subscription journal cursor.',
                    tags: ['Webhooks'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, webhookAdminForbiddenResponse())
                }
                const subscription = await webhooks.get(params.projectId, params.webhookId, user.id)
                if (subscription === null) {
                    return status(404, webhookNotFoundResponse())
                }
                const previousDelivery = await webhooks.getDelivery(
                    params.projectId,
                    params.webhookId,
                    params.deliveryId,
                    user.id
                )
                if (previousDelivery === null) {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Webhook delivery not found',
                        },
                    })
                }

                const timestampMs = now()
                if (options.demoMode === true) {
                    return status(403, {
                        error: {
                            code: 'demo_mode_disabled',
                            message: 'Webhooks are disabled in demo mode',
                        },
                    })
                }
                const secrets = await webhooks.resolveSigningSecrets(
                    params.projectId,
                    params.webhookId,
                    timestampMs
                )
                if (secrets === null) {
                    return status(404, webhookNotFoundResponse())
                }

                const event =
                    previousDelivery.eventType === webhookTestEventType
                        ? createWebhookTestEvent({
                              id: previousDelivery.eventId,
                              projectId: params.projectId,
                              webhookId: params.webhookId,
                              createdAt: previousDelivery.createdAt,
                              studioOrigin: options.studioOrigin,
                          })
                        : await (async () => {
                              const row = await webhooks.readJournalEvent({
                                  projectId: params.projectId,
                                  sequence: previousDelivery.eventSequence,
                                  eventId: previousDelivery.eventId,
                              })
                              if (row === null) return null
                              return mapJournalEventToWebhookEvent(row, {
                                  studioOrigin: options.studioOrigin,
                              })
                          })()

                if (event === null) {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Webhook event not found in project journal',
                        },
                    })
                }

                const existingAttempts = await webhooks.listDeliveriesForEvent(
                    params.projectId,
                    params.webhookId,
                    event.id
                )
                const maxAttempt = existingAttempts.reduce(
                    (max, item) => Math.max(max, item.attemptNumber),
                    previousDelivery.attemptNumber
                )
                const attemptNumber = maxAttempt + 1
                const deliveryId = createId()
                const outcome = await invokeWebhookSender(sender, {
                    subscription,
                    deliveryId,
                    event,
                    secret: secrets.current,
                    timestampMs,
                })
                const redactedExcerpt = redactSecretsFromExcerpt(
                    outcome.responseExcerpt,
                    secrets.current,
                    secrets.previous
                )
                const recorded = await webhooks.recordDelivery({
                    deliveryId,
                    projectId: params.projectId,
                    subscriptionId: params.webhookId,
                    eventId: event.id,
                    eventSequence: previousDelivery.eventSequence,
                    eventType: event.type,
                    attemptNumber,
                    status: outcome.ok ? 'delivered' : 'failed',
                    responseStatus: outcome.responseStatus,
                    durationMs: outcome.durationMs,
                    responseExcerpt: redactedExcerpt,
                    nextAttemptAt: null,
                    manual: true,
                    createdAt: timestampMs,
                })
                if (recorded === null) {
                    return status(404, webhookNotFoundResponse())
                }
                return { delivery: toDeliveryResponse(recorded) }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
