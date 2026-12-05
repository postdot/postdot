import type { RemoteRemovalOutcome } from '@postdot/core'

import { INSTAGRAM_GRAPH_VERSION, type InstagramFetcher } from './publisher'

export const instagramFacebookGraphOrigin = 'https://graph.facebook.com'

export async function deleteInstagramMedia(input: {
    readonly graphOrigin: string | undefined
    readonly mediaId: string
    readonly accessToken: string
    readonly signal: AbortSignal
    readonly fetcher?: InstagramFetcher
}): Promise<RemoteRemovalOutcome> {
    if (input.graphOrigin !== instagramFacebookGraphOrigin || !/^\d+$/.test(input.mediaId)) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage:
                'Instagram media deletion requires Facebook Login and a recorded media ID',
        }
    }

    try {
        const response = await (input.fetcher ?? fetch)(
            `${instagramFacebookGraphOrigin}/${INSTAGRAM_GRAPH_VERSION}/${input.mediaId}`,
            {
                method: 'DELETE',
                headers: { authorization: `Bearer ${input.accessToken}` },
                credentials: 'omit',
                redirect: 'error',
                signal: input.signal,
            }
        )
        const body = (await response.json().catch(() => null)) as {
            readonly success?: unknown
            readonly error?: { readonly code?: unknown; readonly error_subcode?: unknown }
        } | null
        input.signal.throwIfAborted()
        const code = body?.error?.code
        if (response.ok && body?.success === true && !body.error) return { type: 'removed' }
        if (response.status === 401 || code === 190 || code === 102) {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage: 'Reconnect Instagram before deleting this post',
            }
        }
        // Graph may return the same error for an inaccessible or missing object.
        if (code === 100 && body?.error?.error_subcode === 33) {
            return {
                type: 'ambiguous',
                code: 'unexpected_response',
                errorMessage:
                    'Instagram could not confirm whether the post is gone or inaccessible',
            }
        }
        if (response.status === 403 || [3, 10, 200, 283].includes(Number(code))) {
            return {
                type: 'permanent_failure',
                code: 'delete_permission_required',
                errorMessage: 'Grant Instagram content management access and reconnect the channel',
            }
        }
        if ([404, 410].includes(response.status) && code === undefined) {
            return { type: 'removed', alreadyGone: true }
        }
        if (response.status === 429 || [4, 17, 32, 613].includes(Number(code))) {
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'Instagram is rate limiting post deletion',
            }
        }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'Instagram did not confirm deletion in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'Instagram refused to delete this post',
            }
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'Instagram did not confirm deletion',
        }
    } catch (error) {
        const reason: unknown = input.signal.aborted ? input.signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'Instagram did not confirm deletion',
        }
    }
}
