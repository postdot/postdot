import type { RemoteRemovalOutcome } from '@postdot/core'

import { DAILYDEV_API_BASE_URL, type DailydevFetcher } from './contract'
import { isDailydevId } from './profile'

export async function deleteDailydevPost(input: {
    readonly postId: string
    readonly accessToken: string
    readonly signal: AbortSignal
    readonly fetcher?: DailydevFetcher
}): Promise<RemoteRemovalOutcome> {
    if (!isDailydevId(input.postId)) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'daily.dev requires a recorded post identifier',
        }
    }

    try {
        const response = await (input.fetcher ?? fetch)(
            `${DAILYDEV_API_BASE_URL}/posts/${encodeURIComponent(input.postId)}`,
            {
                method: 'DELETE',
                headers: {
                    authorization: `Bearer ${input.accessToken}`,
                    accept: 'application/json',
                },
                credentials: 'omit',
                redirect: 'error',
                signal: input.signal,
            }
        )
        input.signal.throwIfAborted()
        if (response.status === 200 || response.status === 204) {
            if (response.status === 204) return { type: 'removed' }
            const body = (await response.json().catch(() => null)) as {
                readonly success?: unknown
            } | null
            input.signal.throwIfAborted()
            if (body && body.success === true) return { type: 'removed' }
        }
        if (response.status === 404 || response.status === 410) {
            return { type: 'removed', alreadyGone: true }
        }
        if (response.status === 401 || response.status === 403) {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage: 'Reconnect daily.dev with a valid token',
            }
        }
        if (response.status === 429) {
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'daily.dev is rate limiting post deletions',
            }
        }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'daily.dev did not confirm the post deletion in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'daily.dev refused to delete the post',
            }
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'daily.dev did not confirm the post deletion',
        }
    } catch (error) {
        const reason: unknown = input.signal.aborted ? input.signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'daily.dev did not confirm the post deletion',
        }
    }
}
