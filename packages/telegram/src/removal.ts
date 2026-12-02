import type { RemoteRemovalOutcome, RemoteRemovalPermanentFailureCode } from '@postdot/core'

type TelegramRemovalFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export const TELEGRAM_REMOVAL_WINDOW_MS = 48 * 60 * 60 * 1000

function failure(
    code: RemoteRemovalPermanentFailureCode,
    errorMessage: string
): RemoteRemovalOutcome {
    return { type: 'permanent_failure', code, errorMessage }
}

export async function deleteTelegramMessage({
    chatId,
    messageId,
    accessToken,
    fetcher = fetch,
    signal,
}: {
    readonly chatId: string
    readonly messageId: number
    readonly accessToken: string
    readonly fetcher?: TelegramRemovalFetcher
    readonly signal: AbortSignal
}): Promise<RemoteRemovalOutcome> {
    try {
        if (!/^\d+:[A-Za-z0-9_-]+$/.test(accessToken)) {
            return failure(
                'authentication_required',
                'Reconnect the Telegram channel before removing this post'
            )
        }
        const response = await fetcher(`https://api.telegram.org/bot${accessToken}/deleteMessage`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
            redirect: 'error',
            signal,
        })
        const body = (await response.json().catch(() => null)) as {
            readonly ok?: unknown
            readonly result?: unknown
            readonly error_code?: unknown
            readonly description?: unknown
        } | null
        if (response.ok && body?.ok === true && body.result === true) return { type: 'removed' }
        if (
            body?.ok === false &&
            body.error_code === 400 &&
            typeof body.description === 'string' &&
            /\bmessage to delete not found\b/i.test(body.description)
        ) {
            return { type: 'removed', alreadyGone: true }
        }
        if (
            body?.ok === false &&
            body.error_code === 400 &&
            typeof body.description === 'string' &&
            /message can't be deleted for everyone/i.test(body.description)
        ) {
            return failure(
                'removal_window_expired',
                'Telegram only lets bots delete messages within 48 hours of sending'
            )
        }
        if (
            body?.error_code === 400 &&
            typeof body.description === 'string' &&
            /not enough rights|chat not found/i.test(body.description)
        ) {
            return failure(
                'delete_permission_required',
                'Check the Telegram bot permissions and reconnect the channel'
            )
        }
        signal.throwIfAborted()
        if (response.status === 401)
            return failure(
                'authentication_required',
                'Reconnect the Telegram channel before removing this post'
            )
        if (response.status === 403)
            return failure(
                'delete_permission_required',
                'Check the Telegram permissions and reconnect the channel'
            )
        if (response.status === 429)
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'Telegram is rate limiting post deletion',
            }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'Telegram did not confirm deletion in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return failure('invalid_request', 'Telegram refused to delete this post')
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'Telegram did not confirm deletion',
        }
    } catch (error) {
        const reason: unknown = signal.aborted ? signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'Telegram did not confirm deletion',
        }
    }
}
