import type { PostdotClient } from '@postdot/client'
import { webhookEventTypes, type WebhookEventType } from '@postdot/core'

import { MobileApiError } from './api'
import { refusalWord } from './refusals'
import { read, routesOf, settled, type Call } from './routes'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** The addresses a project tells when something happens to its posts. Owners only. */

export interface Webhook {
    readonly id: string
    readonly url: string
    readonly events: readonly WebhookEventType[]
    readonly state: 'active' | 'paused'
}

export interface WebhookDelivery {
    readonly id: string
    readonly eventType: string
    readonly status: 'pending' | 'retrying' | 'delivered' | 'failed'
    readonly responseStatus: number | null
    readonly responseExcerpt: string | null
    readonly manual: boolean
    readonly createdAt: number
}

/** What a new webhook is told of, unless somebody chooses otherwise. */
export const usualEvents: readonly WebhookEventType[] = [
    'publication.due',
    'publication.published',
    'publication.failed',
    'publication.needs_review',
]

const eventLabels: Readonly<Record<WebhookEventType, StudioMessageKey>> = {
    'post.created': studioKey('webhook_event_post_created'),
    'post.updated': studioKey('webhook_event_post_updated'),
    'post.deleted': studioKey('webhook_event_post_deleted'),
    'post.restored': studioKey('webhook_event_post_restored'),
    'publication.scheduled': studioKey('webhook_event_scheduled'),
    'publication.cancelled': studioKey('webhook_event_cancelled'),
    'publication.review_requested': studioKey('webhook_event_review_requested'),
    'publication.review_decided': studioKey('webhook_event_review_decided'),
    'publication.due': studioKey('webhook_event_due'),
    'publication.published': studioKey('webhook_event_published'),
    'publication.removed': studioKey('webhook_event_removed'),
    'publication.failed': studioKey('webhook_event_failed'),
    'publication.needs_review': studioKey('webhook_event_needs_review'),
}

/** The word for an event, or null for one a newer server sends. */
export function eventLabel(type: string): StudioMessageKey | null {
    if (type === 'webhook.test') return studioKey('webhook_event_test')
    return eventLabels[type as WebhookEventType] ?? null
}

/** The events in the order they are always listed, whatever order they were pressed in. */
export const inOrder = (events: readonly string[]): readonly WebhookEventType[] =>
    webhookEventTypes.filter(type => events.includes(type))

export const deliveryLabels: Readonly<Record<WebhookDelivery['status'], StudioMessageKey>> = {
    pending: studioKey('webhooks_status_pending'),
    retrying: studioKey('webhooks_status_retrying'),
    delivered: studioKey('webhooks_status_delivered'),
    failed: studioKey('webhooks_status_failed'),
}

interface WebhookRoutes {
    readonly projects: (args: { readonly projectId: string }) => {
        readonly webhooks: {
            (args: { readonly webhookId: string }): {
                readonly patch: Call<unknown, WebhookInput>
                readonly delete: Call<unknown>
                readonly pause: { readonly post: Call<unknown> }
                readonly resume: { readonly post: Call<unknown> }
                readonly test: { readonly post: Call<{ readonly delivery: WebhookDelivery }> }
                readonly 'rotate-secret': { readonly post: Call<{ readonly secret: string }> }
                readonly deliveries: {
                    (args: { readonly deliveryId: string }): {
                        readonly redeliver: {
                            readonly post: Call<{ readonly delivery: WebhookDelivery }>
                        }
                    }
                    readonly get: Call<{ readonly deliveries: readonly WebhookDelivery[] }>
                }
            }
            readonly get: Call<{ readonly webhooks: readonly Webhook[] }>
            readonly post: Call<{ readonly secret: string }, WebhookInput>
        }
    }
}

export interface WebhookInput {
    readonly url: string
    readonly events: readonly WebhookEventType[]
}

const routes = (client: PostdotClient, projectId: string) =>
    routesOf<WebhookRoutes>(client).projects({ projectId }).webhooks

/** Null for somebody who is not an owner: the server tells them nothing. */
export async function listWebhooks(
    client: PostdotClient,
    projectId: string
): Promise<readonly Webhook[] | null> {
    try {
        return read(await routes(client, projectId).get()).webhooks
    } catch (error) {
        if (error instanceof MobileApiError && error.status === 403) return null
        throw error
    }
}

/** Makes one, and gives the secret nobody can read again. */
export async function addWebhook(client: PostdotClient, projectId: string, input: WebhookInput) {
    return read(await routes(client, projectId).post(input)).secret
}

export async function changeWebhook(
    client: PostdotClient,
    projectId: string,
    webhookId: string,
    input: WebhookInput
) {
    settled(await routes(client, projectId)({ webhookId }).patch(input))
}

export async function pauseWebhook(
    client: PostdotClient,
    projectId: string,
    { id: webhookId, state }: Webhook
) {
    const route = routes(client, projectId)({ webhookId })
    settled(await (state === 'paused' ? route.resume.post() : route.pause.post()))
}

export async function replaceWebhookSecret(
    client: PostdotClient,
    projectId: string,
    webhookId: string
) {
    return read(await routes(client, projectId)({ webhookId })['rotate-secret'].post()).secret
}

export async function testWebhook(client: PostdotClient, projectId: string, webhookId: string) {
    return read(await routes(client, projectId)({ webhookId }).test.post()).delivery
}

export async function removeWebhook(client: PostdotClient, projectId: string, webhookId: string) {
    settled(await routes(client, projectId)({ webhookId }).delete())
}

export async function listDeliveries(client: PostdotClient, projectId: string, webhookId: string) {
    return read(await routes(client, projectId)({ webhookId }).deliveries.get()).deliveries
}

export async function sendAgain(
    client: PostdotClient,
    projectId: string,
    webhookId: string,
    deliveryId: string
) {
    const route = routes(client, projectId)({ webhookId }).deliveries({ deliveryId })
    return read(await route.redeliver.post()).delivery
}

export const webhookRefusal = (error: unknown): StudioMessageKey =>
    error instanceof MobileApiError && error.code === 'invalid_webhook_url'
        ? studioKey('api_invalid_webhook_url')
        : refusalWord(error)

/** An address the server could accept: http or https, without a password or a fragment. */
export function isWebhookAddress(typed: string): boolean {
    return /^https?:\/\/[^\s/?#@]+(?:[/?][^\s#]*)?$/iu.test(typed)
}
