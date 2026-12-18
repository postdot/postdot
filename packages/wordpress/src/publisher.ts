import { createWordPressBasicAuthorization, normalizeWordPressSiteUrl } from './auth'
import {
    WORDPRESS_DEFAULT_TIMEOUT_MS,
    WORDPRESS_MAX_BODY_LENGTH,
    WORDPRESS_MAX_EXCERPT_LENGTH,
    WORDPRESS_MAX_TITLE_LENGTH,
    wordpressPostStatuses,
    type WordPressFetcher,
    type WordPressOperationFailure,
    type WordPressOperationResult,
    type WordPressPublisher,
    type WordPressPublisherOptions,
    type WordPressPublishOutcome,
    type PublishWordPressPostInput,
    type WordPressSiteInfo,
} from './contract'
import { markdownToWordPressHtml } from './markdown'
import { isWordPressSlugValid } from './profile'

function operationSuccess<Value>(value: Value): WordPressOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: WordPressOperationFailure): WordPressOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<WordPressOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<WordPressOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<WordPressOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<WordPressOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<WordPressOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<WordPressOperationFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

interface JsonResponse {
    readonly response: Response
    readonly body: unknown
}

async function readJsonResponse(response: Response): Promise<JsonResponse> {
    const body = await response.json().catch(() => null)
    return { response, body }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function readHttpUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.trim().length === 0) return null
    try {
        const url = new URL(value)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username.length > 0 || url.password.length > 0) return null
        return url.toString()
    } catch {
        return null
    }
}

function readPostId(value: unknown): string | null {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim()
    return null
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('WordPress timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: WordPressFetcher, timeoutMs: number): WordPressFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'publish'
): WordPressOperationFailure {
    const bodyStatus =
        isRecord(body) && isRecord(body.data) && typeof body.data.status === 'number'
            ? body.data.status
            : null
    const status =
        response.status >= 100 && response.status <= 599
            ? response.status
            : (bodyStatus ?? response.status)
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'WordPress redirected the request; check the site URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'WordPress redirected the request; check the site URL'
              )
    }
    if (status === 401) {
        return permanentFailure(
            'authentication_required',
            'WordPress rejected the username or application password'
        )
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'WordPress denied permission to publish posts')
    }
    if (status === 429) {
        return retryableFailure('rate_limited', 'WordPress rate-limited the request')
    }
    if (status === 404) {
        return permanentFailure(
            'site_unreachable',
            'WordPress REST API is unreachable at that site URL'
        )
    }
    if (status === 400 || status === 413 || status === 422) {
        return permanentFailure('invalid_request', 'WordPress rejected the request')
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'WordPress did not confirm the post outcome')
            : retryableFailure('provider_failure', 'WordPress could not verify the site')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'WordPress did not confirm the post outcome')
        : retryableFailure('provider_failure', 'WordPress returned an unexpected site response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): WordPressOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort
                ? 'The WordPress post request timed out'
                : 'The WordPress post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The WordPress site request timed out' : 'WordPress could not verify the site'
    )
}

interface WordPressUser {
    readonly id: string
    readonly name: string
    readonly slug: string
}

function readWordPressUser(value: unknown): WordPressUser | null {
    if (!isRecord(value)) return null
    const id = readPostId(value.id)
    const name = readNonBlank(value.name)
    const slug = readNonBlank(value.slug)
    if (id === null || (name === null && slug === null)) return null
    return { id, name: name ?? slug!, slug: slug ?? name! }
}

function userMayPublish(value: unknown): boolean | null {
    if (!isRecord(value) || !isRecord(value.capabilities)) return null
    return value.capabilities.publish_posts === true
}

function readWordPressSiteName(value: unknown, fallback: string): string {
    if (!isRecord(value)) return fallback
    return readNonBlank(value.name) ?? fallback
}

export function createWordPressPublisher(options: WordPressPublisherOptions): WordPressPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('WordPress fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? WORDPRESS_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        siteUrl: string,
        path: string,
        init: RequestInit,
        authorization: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: WordPressOperationFailure }> {
        try {
            const response = await fetcher(`${siteUrl}${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    accept: 'application/json',
                    authorization,
                    'user-agent': 'Postdot/0.1',
                },
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) return { failure: classifyResponse(response, parsed.body, context) }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    function credentialsAuthorization(
        username: string,
        applicationPassword: string
    ): string | null {
        try {
            return createWordPressBasicAuthorization(username, applicationPassword)
        } catch {
            return null
        }
    }

    return {
        async verifySite(input) {
            let siteUrl: string
            try {
                siteUrl = normalizeWordPressSiteUrl(input.siteUrl)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The WordPress site URL is invalid')
                )
            }
            const authorization = credentialsAuthorization(
                input.username,
                input.applicationPassword
            )
            if (authorization === null) {
                return operationFailure(
                    permanentFailure(
                        'invalid_input',
                        'The WordPress username or application password is invalid'
                    )
                )
            }
            const result = await request(
                siteUrl,
                '/wp-json/wp/v2/users/me?context=edit',
                { method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit' },
                authorization,
                'read'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const user = readWordPressUser(result.body)
            if (user === null) {
                return operationFailure(
                    retryableFailure('provider_failure', 'WordPress returned an invalid user')
                )
            }
            if (userMayPublish(result.body) === false) {
                return operationFailure(
                    permanentFailure(
                        'forbidden',
                        'The WordPress user cannot create or publish posts'
                    )
                )
            }
            let siteName = new URL(siteUrl).hostname
            const siteInfo = await request(
                siteUrl,
                '/wp-json?_fields=name,url',
                { method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit' },
                authorization,
                'read'
            )
            if (!('failure' in siteInfo)) {
                siteName = readWordPressSiteName(siteInfo.body, siteName)
            }
            const value: WordPressSiteInfo = {
                userId: user.id,
                name: user.name,
                slug: user.slug,
                siteName,
                siteUrl,
            }
            return operationSuccess(value)
        },

        async publishPost(input: PublishWordPressPostInput): Promise<WordPressPublishOutcome> {
            let siteUrl: string
            try {
                siteUrl = normalizeWordPressSiteUrl(input.siteUrl)
            } catch {
                return permanentFailure('invalid_input', 'The WordPress site URL is invalid')
            }
            const authorization = credentialsAuthorization(
                input.username,
                input.applicationPassword
            )
            if (authorization === null) {
                return permanentFailure(
                    'invalid_input',
                    'The WordPress username or application password is invalid'
                )
            }
            if (
                input.title.trim().length === 0 ||
                input.title.length > WORDPRESS_MAX_TITLE_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The WordPress post title is invalid')
            }
            if (
                input.bodyText.trim().length === 0 ||
                input.bodyText.length > WORDPRESS_MAX_BODY_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The WordPress post body is invalid')
            }
            const status = input.status ?? 'publish'
            if (!(wordpressPostStatuses as readonly string[]).includes(status)) {
                return permanentFailure('invalid_input', 'The WordPress post status is invalid')
            }

            let excerpt: string | undefined
            if (input.excerpt !== undefined) {
                const trimmed = input.excerpt.trim()
                if (trimmed.length === 0 || input.excerpt.length > WORDPRESS_MAX_EXCERPT_LENGTH) {
                    return permanentFailure(
                        'invalid_input',
                        'The WordPress post excerpt is invalid'
                    )
                }
                excerpt = trimmed
            }

            let slug: string | undefined
            if (input.slug !== undefined) {
                if (!isWordPressSlugValid(input.slug)) {
                    return permanentFailure('invalid_input', 'The WordPress post slug is invalid')
                }
                slug = input.slug.trim()
            }

            const post = {
                title: input.title,
                content: markdownToWordPressHtml(input.bodyText),
                status,
                ...(excerpt === undefined ? {} : { excerpt }),
                ...(slug === undefined ? {} : { slug }),
            }
            const result = await request(
                siteUrl,
                '/wp-json/wp/v2/posts?_fields=id,link',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(post),
                    redirect: 'error',
                    credentials: 'omit',
                },
                authorization,
                'publish'
            )
            if ('failure' in result) return result.failure
            if (!isRecord(result.body)) {
                return ambiguousFailure('unexpected_response', 'WordPress did not confirm the post')
            }
            const id = readPostId(result.body.id)
            if (id === null) {
                return ambiguousFailure('missing_post_id', 'WordPress returned no post identifier')
            }
            const link = readHttpUrl(result.body.link)
            if (link === null) {
                return ambiguousFailure('unexpected_response', 'WordPress returned no post link')
            }
            return { type: 'published', externalId: id, externalUrl: link }
        },
    }
}
