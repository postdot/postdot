import type { RemoteRemovalOutcome } from '@postdot/core'

import { DEVTO_API_ACCEPT, DEVTO_API_BASE_URL, type DevtoFetcher } from './contract'

export async function unpublishDevtoArticle(input: {
    readonly articleId: string
    readonly accessToken: string
    readonly signal: AbortSignal
    readonly fetcher?: DevtoFetcher
}): Promise<RemoteRemovalOutcome> {
    if (!/^[1-9]\d*$/.test(input.articleId)) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'DEV requires a recorded numeric article ID',
        }
    }

    try {
        const response = await (input.fetcher ?? fetch)(
            `${DEVTO_API_BASE_URL}/api/articles/${input.articleId}`,
            {
                method: 'PUT',
                headers: {
                    'api-key': input.accessToken,
                    accept: DEVTO_API_ACCEPT,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ article: { published: false } }),
                credentials: 'omit',
                redirect: 'error',
                signal: input.signal,
            }
        )
        input.signal.throwIfAborted()
        if (response.status === 200) {
            const article = (await response.json().catch(() => null)) as {
                readonly id?: unknown
                readonly published?: unknown
            } | null
            input.signal.throwIfAborted()
            if (article && String(article.id) === input.articleId && article.published !== true)
                return { type: 'removed' }
        }
        if ([404, 410].includes(response.status)) return { type: 'removed', alreadyGone: true }
        if (response.status === 401 || response.status === 403) {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage: 'Reconnect DEV with the article author’s API key',
            }
        }
        if (response.status === 429) {
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'DEV is rate limiting article updates',
            }
        }
        if (response.status === 408 || response.status === 504) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'DEV did not confirm the article became a draft in time',
            }
        }
        if (response.status >= 400 && response.status < 500) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'DEV refused to unpublish the article',
            }
        }
        return {
            type: 'ambiguous',
            code: 'unexpected_response',
            errorMessage: 'DEV did not confirm the article became a draft',
        }
    } catch (error) {
        const reason: unknown = input.signal.aborted ? input.signal.reason : error
        return {
            type: 'ambiguous',
            code:
                reason instanceof Error && reason.name === 'TimeoutError'
                    ? 'provider_timeout'
                    : 'network_failure',
            errorMessage: 'DEV did not confirm the article became a draft',
        }
    }
}
