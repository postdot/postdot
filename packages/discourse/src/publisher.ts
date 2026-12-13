import {
    normalizeDiscourseApiKey,
    normalizeDiscourseApiUsername,
    normalizeDiscourseCategoryId,
    normalizeDiscourseSiteUrl,
} from './auth'
import {
    DISCOURSE_DEFAULT_TIMEOUT_MS,
    DISCOURSE_MAX_BODY_LENGTH,
    DISCOURSE_MAX_TITLE_LENGTH,
    type DiscourseConnection,
    type DiscourseFetcher,
    type DiscourseOperationFailure,
    type DiscourseOperationResult,
    type DiscoursePublishOutcome,
    type DiscoursePublisher,
    type DiscoursePublisherOptions,
    type PublishDiscoursePostInput,
    type VerifyDiscourseConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): DiscourseOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: DiscourseOperationFailure): DiscourseOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<DiscourseOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<DiscourseOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<DiscourseOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<DiscourseOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<DiscourseOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<DiscourseOperationFailure, { readonly type: 'ambiguous' }> {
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

function readPostId(value: unknown): string | null {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
    if (typeof value === 'string' && /^\d+$/u.test(value.trim())) return value.trim()
    return null
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Discourse timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: DiscourseFetcher, timeoutMs: number): DiscourseFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

interface DiscourseErrorInfo {
    readonly errorType: string | null
    readonly waitSeconds: number | null
}

function readDiscourseError(body: unknown): DiscourseErrorInfo {
    if (!isRecord(body)) return { errorType: null, waitSeconds: null }
    const errorType = readNonBlank(body.error_type)
    let waitSeconds: number | null = null
    if (isRecord(body.extras)) {
        const raw = Number(body.extras.wait_seconds)
        if (Number.isFinite(raw) && raw >= 0) {
            waitSeconds = Math.ceil(raw)
        }
    }
    return { errorType, waitSeconds }
}

function readRetryAfterMs(response: Response, body: unknown): number | null {
    const header = response.headers.get('retry-after')
    if (header !== null) {
        const trimmed = header.trim()
        if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
            const seconds = Number(trimmed)
            if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds) * 1_000
        }
    }
    const waitSeconds = readDiscourseError(body).waitSeconds
    return waitSeconds === null ? null : waitSeconds * 1_000
}

function rateLimitedFailure(response: Response, body: unknown): DiscourseOperationFailure {
    const retryAfterMs = readRetryAfterMs(response, body)
    return retryableFailure(
        'rate_limited',
        retryAfterMs === null
            ? 'Discourse rate-limited the request; retry later'
            : `Discourse rate-limited the request; retry after ${retryAfterMs} milliseconds`
    )
}

const AUTHENTICATION_ERROR_TYPES = new Set(['invalid_access', 'not_logged_in'])

const MAX_ERROR_SUMMARY_LENGTH = 200

function readErrorSummary(body: unknown): string | null {
    if (!isRecord(body) || !Array.isArray(body.errors)) return null
    for (const entry of body.errors) {
        if (typeof entry !== 'string') continue
        let withoutControls = ''
        for (const character of entry) {
            const code = character.codePointAt(0) ?? 0
            withoutControls += code < 0x20 || code === 0x7f ? ' ' : character
        }
        const cleaned = withoutControls.replace(/\s+/gu, ' ').trim()
        if (cleaned.length > 0) return cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH)
    }
    return null
}

function invalidRequestFailure(body: unknown): DiscourseOperationFailure {
    const summary = readErrorSummary(body)
    return permanentFailure(
        'invalid_request',
        summary === null
            ? 'Discourse rejected the request'
            : `Discourse rejected the request: ${summary}`
    )
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'publish'
): DiscourseOperationFailure {
    const { errorType } = readDiscourseError(body)
    if (errorType !== null && AUTHENTICATION_ERROR_TYPES.has(errorType)) {
        return permanentFailure(
            'authentication_required',
            'Discourse rejected the API username or API key'
        )
    }
    if (errorType === 'invalid_parameters') {
        return invalidRequestFailure(body)
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'Discourse redirected the request; check the site URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Discourse redirected the request; check the site URL'
              )
    }
    if (status === 401) {
        return permanentFailure(
            'authentication_required',
            'Discourse rejected the API username or API key'
        )
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'Discourse denied permission for this request')
    }
    if (status === 404) {
        return permanentFailure('not_found', 'Discourse could not find the requested resource')
    }
    if (status === 429) {
        return rateLimitedFailure(response, body)
    }
    if (status === 400 || status === 413 || status === 422) {
        return invalidRequestFailure(body)
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Discourse did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Discourse could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Discourse did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Discourse returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): DiscourseOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort
                ? 'The Discourse post request timed out'
                : 'The Discourse post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Discourse connection request timed out'
            : 'Discourse could not verify the connection'
    )
}

const TOPIC_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

function readTopicUrl(siteUrl: string, body: unknown): { id: string; url: string } | null {
    if (!isRecord(body)) return null
    const topicId = readPostId(body.topic_id)
    const postId = readPostId(body.id)
    const id = topicId ?? postId
    if (id === null) return null
    const slug = readNonBlank(body.topic_slug)
    if (topicId !== null && slug !== null && TOPIC_SLUG_PATTERN.test(slug)) {
        return { id, url: `${siteUrl}/t/${slug}/${topicId}` }
    }
    return { id, url: `${siteUrl}/t/${id}` }
}

function readCategoryName(body: unknown): string | null {
    if (!isRecord(body)) return null
    const category = isRecord(body.category) ? body.category : body
    return readNonBlank(category.name)
}

function scopeAllowsWrite(scope: unknown): boolean {
    if (!isRecord(scope)) return false
    const key = readNonBlank(scope.key)
    if (key === 'topics:write' || key === 'posts:create') return true
    const resource = readNonBlank(scope.resource)
    const action = readNonBlank(scope.action)
    if (resource === 'topics' && action === 'write') return true
    if (resource === 'posts' && action === 'create') return true
    if (resource === 'global' && action !== null && action !== 'read') return true
    return false
}

/**
 * Discourse returns an empty `scopes` array for global (non-granular) API
 * keys, which may do everything. A non-empty list is a granular key: it must
 * explicitly permit writing topics or posts.
 */
function readScopesWritePermission(body: unknown): boolean | null {
    if (!isRecord(body)) return null
    if (body.scopes === undefined || body.scopes === null) return true
    if (!Array.isArray(body.scopes)) return null
    if (body.scopes.length === 0) return true
    return body.scopes.some(scopeAllowsWrite)
}

export function createDiscoursePublisher(options: DiscoursePublisherOptions): DiscoursePublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Discourse fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? DISCOURSE_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        siteUrl: string,
        path: string,
        init: RequestInit,
        apiUsername: string,
        apiKey: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: DiscourseOperationFailure }> {
        try {
            const response = await fetcher(`${siteUrl}${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    'api-key': apiKey,
                    'api-username': apiUsername,
                    accept: 'application/json',
                    'user-agent': 'Postdot/0.1',
                },
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) return { failure: classifyResponse(response, parsed.body, context) }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    function normalizeCredentials(
        input: VerifyDiscourseConnectionInput | PublishDiscoursePostInput
    ): {
        readonly siteUrl: string
        readonly apiUsername: string
        readonly apiKey: string
        readonly categoryId: number | null
    } | null {
        try {
            return {
                siteUrl: normalizeDiscourseSiteUrl(input.siteUrl),
                apiUsername: normalizeDiscourseApiUsername(input.apiUsername),
                apiKey: normalizeDiscourseApiKey(input.apiKey),
                categoryId:
                    input.categoryId === undefined
                        ? null
                        : normalizeDiscourseCategoryId(input.categoryId),
            }
        } catch {
            return null
        }
    }

    return {
        async verifyConnection(input: VerifyDiscourseConnectionInput) {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return operationFailure(
                    permanentFailure(
                        'invalid_input',
                        'The Discourse site URL, API username, API key or category ID is invalid'
                    )
                )
            }

            // `/session/current.json` is rejected for granular API keys, while
            // `/session/scopes.json` is whitelisted for every valid key. A
            // global key reports empty scopes; a granular key must permit
            // writing topics or posts.
            const scopes = await request(
                credentials.siteUrl,
                '/session/scopes.json',
                { method: 'GET' },
                credentials.apiUsername,
                credentials.apiKey,
                'read'
            )
            if ('failure' in scopes) return operationFailure(scopes.failure)
            const mayWrite = readScopesWritePermission(scopes.body)
            if (mayWrite === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Discourse returned an invalid session')
                )
            }
            if (!mayWrite) {
                return operationFailure(
                    permanentFailure(
                        'forbidden',
                        'This Discourse API key cannot write topics. Use a global key or a key with the topics:write scope'
                    )
                )
            }
            const username = credentials.apiUsername
            const accountId = username

            let categoryName: string | null = null
            if (credentials.categoryId !== null) {
                const category = await request(
                    credentials.siteUrl,
                    `/c/${credentials.categoryId}/show.json`,
                    { method: 'GET' },
                    credentials.apiUsername,
                    credentials.apiKey,
                    'read'
                )
                if ('failure' in category) return operationFailure(category.failure)
                categoryName = readCategoryName(category.body)
                if (categoryName === null) {
                    return operationFailure(
                        retryableFailure(
                            'invalid_response',
                            'Discourse returned an invalid category'
                        )
                    )
                }
            }

            return operationSuccess({
                accountId,
                username,
                siteUrl: credentials.siteUrl,
                categoryId: credentials.categoryId,
                categoryName,
            } satisfies DiscourseConnection)
        },

        async publishPost(input: PublishDiscoursePostInput): Promise<DiscoursePublishOutcome> {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return permanentFailure(
                    'invalid_input',
                    'The Discourse site URL, API username, API key or category ID is invalid'
                )
            }
            if (
                typeof input.title !== 'string' ||
                input.title.trim().length === 0 ||
                input.title.length > DISCOURSE_MAX_TITLE_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Discourse post title is invalid')
            }
            if (
                typeof input.bodyText !== 'string' ||
                input.bodyText.trim().length === 0 ||
                input.bodyText.length > DISCOURSE_MAX_BODY_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Discourse post body is invalid')
            }

            const result = await request(
                credentials.siteUrl,
                '/posts.json',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        title: input.title,
                        raw: input.bodyText,
                        ...(credentials.categoryId === null
                            ? {}
                            : { category: credentials.categoryId }),
                    }),
                },
                credentials.apiUsername,
                credentials.apiKey,
                'publish'
            )
            if ('failure' in result) return result.failure
            const topic = readTopicUrl(credentials.siteUrl, result.body)
            if (topic === null) {
                if (!isRecord(result.body)) {
                    return ambiguousFailure(
                        'unexpected_response',
                        'Discourse did not confirm the post'
                    )
                }
                return ambiguousFailure('missing_post_id', 'Discourse returned no post identifier')
            }
            return { type: 'published', externalId: topic.id, externalUrl: topic.url }
        },
    }
}

export function verifyDiscourseConnection(
    input: VerifyDiscourseConnectionInput & {
        readonly fetcher: DiscourseFetcher
        readonly timeoutMs?: number
    }
): Promise<DiscourseOperationResult<DiscourseConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createDiscoursePublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishDiscoursePost(
    input: PublishDiscoursePostInput & {
        readonly fetcher: DiscourseFetcher
        readonly timeoutMs?: number
    }
): Promise<DiscoursePublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createDiscoursePublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPost(rest)
}
