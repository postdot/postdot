import type { RemoteRemovalOutcome } from '@postdot/core'

import { X_API_BASE_URL, X_DEFAULT_TIMEOUT_MS, type XFetcher } from './contract'

export interface DeleteXTweetInput {
    readonly accessToken: string
    readonly tweetId: string
    readonly apiBaseUrl?: string
    readonly fetcher?: XFetcher
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function redactToken(message: string, token: string): string {
    if (token.length === 0) return message
    return message
        .replaceAll(token, '[redacted]')
        .replaceAll(encodeURIComponent(token), '[redacted]')
}

function responseErrorMessage(body: unknown, fallback: string, token: string): string {
    if (isRecord(body)) {
        if (typeof body.detail === 'string' && body.detail.trim().length > 0) {
            return redactToken(body.detail.trim(), token).slice(0, 500)
        }
        if (Array.isArray(body.errors) && body.errors.length > 0) {
            const first = body.errors[0]
            if (
                isRecord(first) &&
                typeof first.message === 'string' &&
                first.message.trim().length > 0
            ) {
                return redactToken(first.message.trim(), token).slice(0, 500)
            }
        }
        if (typeof body.title === 'string' && body.title.trim().length > 0) {
            return redactToken(body.title.trim(), token).slice(0, 500)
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
 * Deletes a published X post via `DELETE /2/tweets/:id`.
 * Uses the existing `tweet.write` OAuth 2.0 scope. A 404 response is treated as
 * an idempotent success because the post is already gone on X.
 */
export async function deleteXTweet(input: DeleteXTweetInput): Promise<RemoteRemovalOutcome> {
    if (!/^\d+$/.test(input.tweetId)) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The X post identifier is invalid',
        }
    }

    if (input.signal?.aborted) {
        return {
            type: 'ambiguous',
            code: 'provider_timeout',
            errorMessage: 'The X deletion request timed out before completion',
        }
    }

    const apiBaseUrl = (input.apiBaseUrl ?? X_API_BASE_URL).replace(/\/+$/, '')
    const fetcher = input.fetcher ?? fetch
    const timeoutMs = input.timeoutMs ?? X_DEFAULT_TIMEOUT_MS
    const controller = new AbortController()
    const onAbort = () => controller.abort(input.signal?.reason)
    input.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(
        () => controller.abort(new DOMException('Timeout', 'TimeoutError')),
        timeoutMs
    )

    try {
        const response = await fetcher(
            `${apiBaseUrl}/2/tweets/${encodeURIComponent(input.tweetId)}`,
            {
                method: 'DELETE',
                headers: {
                    accept: 'application/json',
                    authorization: `Bearer ${input.accessToken}`,
                },
                signal: controller.signal,
            }
        )

        if (response.status === 204) {
            return { type: 'removed' }
        }
        if (response.status === 404) {
            return { type: 'removed', alreadyGone: true }
        }

        const body = await response.json().catch(() => null)
        if (response.status === 200) {
            if (isRecord(body) && isRecord(body.data) && body.data.deleted === true) {
                return { type: 'removed' }
            }
            return {
                type: 'ambiguous',
                code: 'unexpected_response',
                errorMessage: 'X did not confirm whether the post was deleted',
            }
        }
        if (response.status === 401) {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage: responseErrorMessage(
                    body,
                    'X rejected the publisher token',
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
                    'X denied permission to delete this post',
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
                    'X rate limited the deletion request',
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
                    `X rejected the deletion request (${response.status})`,
                    input.accessToken
                ),
            }
        }
        return {
            type: 'ambiguous',
            code: 'provider_failure',
            errorMessage: responseErrorMessage(
                body,
                `X returned an uncertain deletion response (${response.status})`,
                input.accessToken
            ),
        }
    } catch (error) {
        if (isTimeoutOrAbort(error, controller.signal)) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'The X deletion request timed out before a response arrived',
            }
        }
        return {
            type: 'ambiguous',
            code: 'network_failure',
            errorMessage: 'Could not reach X to confirm whether the post was deleted',
        }
    } finally {
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
    }
}
