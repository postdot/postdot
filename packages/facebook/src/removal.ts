import type { RemoteRemovalOutcome, RemoteRemovalPermanentFailureCode } from '@postdot/core'

import { FACEBOOK_GRAPH_VERSION, type FacebookFetcher } from './publisher'

function failure(
    code: RemoteRemovalPermanentFailureCode,
    errorMessage: string
): RemoteRemovalOutcome {
    return { type: 'permanent_failure', code, errorMessage }
}

export async function deleteFacebookPagePost({
    postId,
    accessToken,
    fetcher = fetch,
    signal,
}: {
    readonly postId: string
    readonly accessToken: string
    readonly fetcher?: FacebookFetcher
    readonly signal: AbortSignal
}): Promise<RemoteRemovalOutcome> {
    try {
        const response = await fetcher(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/${encodeURIComponent(postId)}`,
            {
                method: 'DELETE',
                headers: { authorization: `Bearer ${accessToken}` },
                redirect: 'error',
                signal,
            }
        )
        const body = (await response.json().catch(() => null)) as {
            readonly success?: unknown
            readonly error?: { readonly code?: unknown; readonly error_subcode?: unknown }
        } | null
        if (response.ok && body?.success === true) return { type: 'removed' }
        const code = body?.error?.code
        if (code === 190 || code === 102 || response.status === 401)
            return failure(
                'authentication_required',
                'Reconnect the Facebook Page before removing this post'
            )
        if (typeof code === 'number' && [3, 10, 200, 283].includes(code)) {
            return failure(
                'delete_permission_required',
                'Check that the Facebook app and Page allow post deletion, then reconnect'
            )
        }
        // Graph can report a missing object or insufficient access with the same error.
        // Only accept absence when the response explicitly identifies a deleted object.
        if (code === 100 && body?.error?.error_subcode === 33) {
            return {
                type: 'ambiguous',
                code: 'unexpected_response',
                errorMessage:
                    'Facebook could not confirm whether this Page post is gone or inaccessible',
            }
        }
        if (response.status === 404 && code === undefined) {
            return { type: 'removed', alreadyGone: true }
        }
        if (typeof code === 'number' && [4, 17, 32, 613, 80001].includes(code)) {
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'Facebook is rate limiting post deletion',
            }
        }
        signal.throwIfAborted()
        if (response.status === 403)
            return failure(
                'delete_permission_required',
                'Check the Facebook permissions and reconnect the channel'
            )
        if (response.status === 429)
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'Facebook is rate limiting post deletion',
            }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'Facebook did not confirm deletion in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return failure('invalid_request', 'Facebook refused to delete this post')
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'Facebook did not confirm deletion',
        }
    } catch (error) {
        const reason: unknown = signal.aborted ? signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'Facebook did not confirm deletion',
        }
    }
}
