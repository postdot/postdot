import type { RemoteRemovalOutcome, RemoteRemovalPermanentFailureCode } from '@postdot/core'

import { DISCORD_API_BASE_URL, DISCORD_API_VERSION, type DiscordFetcher } from './contract'

function failure(
    code: RemoteRemovalPermanentFailureCode,
    errorMessage: string
): RemoteRemovalOutcome {
    return { type: 'permanent_failure', code, errorMessage }
}

export async function deleteDiscordMessage({
    channelId,
    messageId,
    accessToken,
    fetcher = fetch,
    signal,
}: {
    readonly channelId: string
    readonly messageId: string
    readonly accessToken: string
    readonly fetcher?: DiscordFetcher
    readonly signal: AbortSignal
}): Promise<RemoteRemovalOutcome> {
    try {
        const response = await fetcher(
            `${DISCORD_API_BASE_URL}/api/${DISCORD_API_VERSION}/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`,
            {
                method: 'DELETE',
                headers: { authorization: `Bot ${accessToken}` },
                redirect: 'error',
                signal,
            }
        )
        if (response.status === 204) return { type: 'removed' }
        if (response.status === 404) {
            const body = (await response.json().catch(() => null)) as {
                readonly code?: unknown
            } | null
            if (body?.code === 10008) return { type: 'removed', alreadyGone: true }
            if (body?.code === 10003)
                return failure(
                    'delete_permission_required',
                    'Reconnect the Discord channel and check that the bot can access it'
                )
        }
        signal.throwIfAborted()
        if (response.status === 401)
            return failure(
                'authentication_required',
                'Reconnect the Discord channel before removing this post'
            )
        if (response.status === 403)
            return failure(
                'delete_permission_required',
                'Check the Discord permissions and reconnect the channel'
            )
        if (response.status === 429)
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'Discord is rate limiting post deletion',
            }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'Discord did not confirm deletion in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return failure('invalid_request', 'Discord refused to delete this post')
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'Discord did not confirm deletion',
        }
    } catch (error) {
        const reason: unknown = signal.aborted ? signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'Discord did not confirm deletion',
        }
    }
}
