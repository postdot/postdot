import { createHmac, timingSafeEqual } from 'node:crypto'

import {
    createCustomHttpEndpointAuthorizer,
    createNodeHttpRequester,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    POSTDOT_WEBHOOK_VERSION,
    type CustomHttpEgressOptions,
    type CustomHttpRequest,
    type CustomHttpRequester,
} from '@postdot/custom-http'
import {
    truncateWebhookResponseExcerpt,
    WEBHOOK_RESPONSE_EXCERPT_MAX_BYTES,
} from '@postdot/db'

import {
    redactSecretsFromExcerpt,
    type WebhookEventSender,
    type WebhookSendInput,
    type WebhookSendOutcome,
} from './runtime'

export const WEBHOOK_DELIVERY_TIMEOUT_MS = 10_000
export const WEBHOOK_DELIVERY_MAX_RESPONSE_BYTES = WEBHOOK_RESPONSE_EXCERPT_MAX_BYTES
export const WEBHOOK_SIGNATURE_MAX_AGE_SECONDS = 300

export type CustomHttpEndpointAuthorizer = ReturnType<typeof createCustomHttpEndpointAuthorizer>

export interface WebhookHttpHeaders extends Readonly<Record<string, string>> {
    readonly 'content-type': 'application/json'
    readonly 'x-postdot-event': string
    readonly 'x-postdot-delivery-id': string
    readonly 'x-postdot-timestamp': string
    readonly 'x-postdot-signature': string
    readonly 'x-postdot-webhook-version': typeof POSTDOT_WEBHOOK_VERSION
}

export interface CreateWebhookHttpSenderOptions extends CustomHttpEgressOptions {
    readonly authorizer?: CustomHttpEndpointAuthorizer
    readonly requester?: CustomHttpRequester
    readonly timeoutMs?: number
    readonly maxResponseBytes?: number
    readonly now?: () => number
}

/**
 * Computes the `x-postdot-signature` header value (`sha256=<hex>`) over
 * `"${timestampSeconds}.${rawBody}"`.
 *
 * During a secret rotation grace window, Postdot always signs outbound
 * deliveries with the subscription's current secret only; receivers may accept
 * either the current secret or the previous secret while the rotation window
 * remains open.
 */
export function computeWebhookSignature(
    secret: string,
    timestampSeconds: string,
    rawBody: string
): string {
    const mac = createHmac('sha256', secret)
        .update(`${timestampSeconds}.${rawBody}`)
        .digest('hex')
    return `sha256=${mac}`
}

/**
 * Constant-time webhook signature verification helper matching the receiver
 * verification contract in SPEC-014 and the documentation snippet.
 */
export function verifyWebhookSignature(input: {
    readonly rawBody: string
    readonly timestampHeader: string | null | undefined
    readonly signatureHeader: string | null | undefined
    readonly secrets: readonly string[]
    readonly nowMs?: number
    readonly maxAgeSeconds?: number
}): boolean {
    const {
        rawBody,
        timestampHeader,
        signatureHeader,
        secrets,
        nowMs = Date.now(),
        maxAgeSeconds = WEBHOOK_SIGNATURE_MAX_AGE_SECONDS,
    } = input
    if (!timestampHeader || !signatureHeader) return false
    const timestamp = Number(timestampHeader)
    if (!Number.isFinite(timestamp)) return false
    if (Math.abs(Date.now === undefined ? 0 : nowMs / 1000 - timestamp) > maxAgeSeconds) {
        return false
    }

    const signed = `${timestampHeader}.${rawBody}`
    const received = Buffer.from(signatureHeader, 'utf8')

    return secrets.some(secret => {
        if (!secret) return false
        const expected = Buffer.from(
            `sha256=${createHmac('sha256', secret).update(signed).digest('hex')}`,
            'utf8'
        )
        return (
            expected.byteLength === received.byteLength &&
            timingSafeEqual(expected, received)
        )
    })
}

export function buildWebhookRequestHeaders(input: {
    readonly eventType: string
    readonly deliveryId: string
    readonly timestampMs: number
    readonly rawBody: string
    readonly secret: string
}): WebhookHttpHeaders {
    const timestampSeconds = Math.floor(input.timestampMs / 1000).toString()
    // During a secret rotation window, sign with the current secret only.
    // Receivers accept either the current or previous secret during the 24h window.
    const signature = computeWebhookSignature(input.secret, timestampSeconds, input.rawBody)
    return {
        'content-type': 'application/json',
        'x-postdot-event': input.eventType,
        'x-postdot-delivery-id': input.deliveryId,
        'x-postdot-timestamp': timestampSeconds,
        'x-postdot-signature': signature,
        'x-postdot-webhook-version': POSTDOT_WEBHOOK_VERSION,
    }
}

export function createWebhookHttpSender(
    options: CreateWebhookHttpSenderOptions = {}
): WebhookEventSender {
    const authorizer =
        options.authorizer ??
        createCustomHttpEndpointAuthorizer({
            privateDestinations: options.privateDestinations,
            resolveHostname: options.resolveHostname,
        })
    const requester = options.requester ?? createNodeHttpRequester()
    const timeoutMs = options.timeoutMs ?? WEBHOOK_DELIVERY_TIMEOUT_MS
    const maxResponseBytes = options.maxResponseBytes ?? WEBHOOK_DELIVERY_MAX_RESPONSE_BYTES
    const clock = options.now ?? Date.now

    return async (input: WebhookSendInput): Promise<WebhookSendOutcome> => {
        const startedAt = clock()
        let targetUrl: URL
        try {
            targetUrl = new URL(input.subscription.url)
        } catch {
            return {
                ok: false,
                responseStatus: null,
                durationMs: Math.max(0, clock() - startedAt),
                responseExcerpt: 'Webhook destination URL is invalid',
            }
        }

        if (targetUrl.username.length > 0 || targetUrl.password.length > 0) {
            return {
                ok: false,
                responseStatus: null,
                durationMs: Math.max(0, clock() - startedAt),
                responseExcerpt: 'Webhook destination URL must not contain credentials',
            }
        }
        if (targetUrl.hash.length > 0) {
            return {
                ok: false,
                responseStatus: null,
                durationMs: Math.max(0, clock() - startedAt),
                responseExcerpt: 'Webhook destination URL must not contain a fragment',
            }
        }

        let authorizedOrigin
        try {
            // Authorize the destination at send time and pin the resolved IP address
            // so the HTTP client connects directly to that address without re-resolving DNS.
            authorizedOrigin = await authorizer.authorize(targetUrl.origin)
        } catch (error) {
            const elapsed = Math.max(0, clock() - startedAt)
            if (error instanceof CustomHttpResolutionError) {
                return {
                    ok: false,
                    responseStatus: null,
                    durationMs: elapsed,
                    responseExcerpt: 'Webhook destination hostname could not be resolved',
                }
            }
            if (error instanceof CustomHttpPolicyError) {
                return {
                    ok: false,
                    responseStatus: null,
                    durationMs: elapsed,
                    responseExcerpt: redactSecretsFromExcerpt(error.message, input.secret),
                }
            }
            return {
                ok: false,
                responseStatus: null,
                durationMs: elapsed,
                responseExcerpt: 'Webhook destination could not be authorized',
            }
        }

        const rawBody = JSON.stringify(input.event)
        const bodyBytes = Buffer.from(rawBody, 'utf8')
        const headers = buildWebhookRequestHeaders({
            eventType: input.event.type,
            deliveryId: input.deliveryId,
            timestampMs: input.timestampMs,
            rawBody,
            secret: input.secret,
        })

        const request: CustomHttpRequest = {
            method: 'POST',
            url: targetUrl,
            address: authorizedOrigin.selectedAddress,
            headers,
            body: {
                contentType: 'application/json',
                contentLength: bodyBytes.byteLength,
                async write(writeChunk) {
                    await writeChunk(bodyBytes)
                },
            },
            maxResponseBytes,
        }

        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await requester.request(request, controller.signal)
            const durationMs = Math.max(0, clock() - startedAt)
            const ok = response.status >= 200 && response.status <= 299
            const excerpt = truncateWebhookResponseExcerpt(
                redactSecretsFromExcerpt(
                    response.body.length > 0 ? response.body : null,
                    input.secret
                ),
                maxResponseBytes
            )
            return {
                ok,
                responseStatus: response.status,
                durationMs,
                responseExcerpt: excerpt,
            }
        } catch (error) {
            const durationMs = Math.max(0, clock() - startedAt)
            const message = controller.signal.aborted
                ? `Webhook delivery timed out after ${timeoutMs}ms`
                : error instanceof Error
                  ? error.message
                  : 'Webhook HTTP request failed'
            return {
                ok: false,
                responseStatus: null,
                durationMs,
                responseExcerpt: truncateWebhookResponseExcerpt(
                    redactSecretsFromExcerpt(message, input.secret),
                    maxResponseBytes
                ),
            }
        } finally {
            clearTimeout(timer)
        }
    }
}
