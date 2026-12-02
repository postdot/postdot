import type { RemoteRemovalOutcome, RemoteRemovalPermanentFailureCode } from '@postdot/core'

import {
    LINKEDIN_API_BASE_URL,
    LINKEDIN_DEFAULT_API_VERSION,
    type LinkedInFetcher,
} from './contract'

function failure(
    code: RemoteRemovalPermanentFailureCode,
    errorMessage: string
): RemoteRemovalOutcome {
    return { type: 'permanent_failure', code, errorMessage }
}

export async function deleteLinkedInPost({
    postUrn,
    accessToken,
    fetcher = fetch,
    signal,
}: {
    readonly postUrn: string
    readonly accessToken: string
    readonly fetcher?: LinkedInFetcher
    readonly signal: AbortSignal
}): Promise<RemoteRemovalOutcome> {
    try {
        const response = await fetcher(
            `${LINKEDIN_API_BASE_URL}/rest/posts/${encodeURIComponent(postUrn)}`,
            {
                method: 'DELETE',
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    'linkedin-version': LINKEDIN_DEFAULT_API_VERSION,
                    'x-restli-protocol-version': '2.0.0',
                    'x-restli-method': 'DELETE',
                },
                redirect: 'error',
                signal,
            }
        )
        // LinkedIn returns 204 even when this post was previously deleted, or 404 when gone.
        if (response.status === 204) return { type: 'removed' }
        if (response.status === 404) return { type: 'removed', alreadyGone: true }
        signal.throwIfAborted()
        if (response.status === 401)
            return failure(
                'authentication_required',
                'Reconnect the LinkedIn channel before removing this post'
            )
        if (response.status === 403)
            return failure(
                'delete_permission_required',
                'Check the LinkedIn permissions and reconnect the channel'
            )
        if (response.status === 429)
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'LinkedIn is rate limiting post deletion',
            }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'LinkedIn did not confirm deletion in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return failure('invalid_request', 'LinkedIn refused to delete this post')
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'LinkedIn did not confirm deletion',
        }
    } catch (error) {
        const reason: unknown = signal.aborted ? signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'LinkedIn did not confirm deletion',
        }
    }
}
