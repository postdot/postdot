import type { RemoteRemovalOutcome } from '@postdot/core'

import { MASTODON_DEFAULT_TIMEOUT_MS, type MastodonFetcher } from './contract'
import { normalizeMastodonInstanceOrigin } from './publisher'

export interface DeleteMastodonStatusInput {
    readonly baseUrl: string
    readonly accessToken: string
    readonly statusId: string
    readonly fetcher?: MastodonFetcher
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
}

function redactToken(message: string, token: string): string {
    if (token.length === 0) return message
    return message
        .replaceAll(token, '[redacted]')
        .replaceAll(encodeURIComponent(token), '[redacted]')
}

function responseErrorMessage(body: unknown, fallback: string, token: string): string {
    if (body !== null && typeof body === 'object' && 'error' in body) {
        const error = (body as Record<string, unknown>).error
        if (typeof error === 'string' && error.trim().length > 0) {
            return redactToken(error.trim(), token).slice(0, 500)
        }
    }
    return fallback
}

function isTimeoutOrAbort(error: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return true
    if (
        error instanceof DOMException &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
        return true
    }
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        return true
    }
    return false
}

/**
 * Deletes a published Mastodon status via `DELETE /api/v1/statuses/:id`.
 * Uses the existing `write:statuses` scope. A 404 or 410 response is treated as
 * an idempotent success because the status is already gone on the server.
 */
export async function deleteMastodonStatus(
    input: DeleteMastodonStatusInput
): Promise<RemoteRemovalOutcome> {
    if (!/^\d+$/.test(input.statusId)) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The Mastodon status identifier is invalid',
        }
    }

    let origin: string
    try {
        origin = normalizeMastodonInstanceOrigin(input.baseUrl)
    } catch {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The Mastodon server address is invalid',
        }
    }

    if (input.signal?.aborted) {
        return {
            type: 'ambiguous',
            code: 'provider_timeout',
            errorMessage: 'The Mastodon deletion request timed out before completion',
        }
    }

    const fetcher = input.fetcher ?? fetch
    const timeoutMs = input.timeoutMs ?? MASTODON_DEFAULT_TIMEOUT_MS
    const controller = new AbortController()
    const onAbort = () => controller.abort(input.signal?.reason)
    input.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(
        () => controller.abort(new DOMException('Timeout', 'TimeoutError')),
        timeoutMs
    )

    try {
        const response = await fetcher(
            `${origin}/api/v1/statuses/${encodeURIComponent(input.statusId)}`,
            {
                method: 'DELETE',
                headers: {
                    accept: 'application/json',
                    authorization: `Bearer ${input.accessToken}`,
                },
                signal: controller.signal,
            }
        )

        if (response.status === 200 || response.status === 204) {
            return { type: 'removed' }
        }
        if (response.status === 404 || response.status === 410) {
            return { type: 'removed', alreadyGone: true }
        }

        const body = await response.json().catch(() => null)
        if (response.status === 401) {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage: responseErrorMessage(
                    body,
                    'Mastodon rejected the publisher token',
                    input.accessToken
                ),
            }
        }
        if (response.status === 403) {
            return {
                type: 'permanent_failure',
                code: 'forbidden',
                errorMessage: responseErrorMessage(
                    body,
                    'Mastodon denied permission to delete this status',
                    input.accessToken
                ),
            }
        }
        if (response.status === 429) {
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: responseErrorMessage(
                    body,
                    'Mastodon rate limited the deletion request',
                    input.accessToken
                ),
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: responseErrorMessage(
                    body,
                    `Mastodon rejected the deletion request (${response.status})`,
                    input.accessToken
                ),
            }
        }
        return {
            type: 'ambiguous',
            code: 'provider_failure',
            errorMessage: responseErrorMessage(
                body,
                `Mastodon returned an uncertain deletion response (${response.status})`,
                input.accessToken
            ),
        }
    } catch (error) {
        if (isTimeoutOrAbort(error, controller.signal)) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'The Mastodon deletion request timed out before a response arrived',
            }
        }
        return {
            type: 'ambiguous',
            code: 'network_failure',
            errorMessage: 'Could not reach Mastodon to confirm whether the status was deleted',
        }
    } finally {
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
    }
}
