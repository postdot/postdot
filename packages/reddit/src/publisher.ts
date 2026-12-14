import {
    normalizeRedditAccessToken,
    normalizeRedditApiBaseUrl,
    normalizeRedditFlairId,
    normalizeRedditLinkUrl,
    normalizeRedditPermalink,
    normalizeRedditSubreddit,
} from './auth'
import {
    REDDIT_API_BASE_URL,
    REDDIT_DEFAULT_TIMEOUT_MS,
    REDDIT_MAX_RESPONSE_BYTES,
    REDDIT_MAX_TEXT_LENGTH,
    REDDIT_MAX_TITLE_LENGTH,
    REDDIT_USER_AGENT,
    type PublishRedditPostInput,
    type RedditConnection,
    type RedditFetcher,
    type RedditOperationFailure,
    type RedditOperationResult,
    type RedditPublishOutcome,
    type RedditPublisher,
    type RedditPublisherOptions,
    type VerifyRedditConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): RedditOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: RedditOperationFailure): RedditOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<RedditOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<RedditOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<RedditOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<RedditOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<RedditOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<RedditOperationFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

interface JsonResponse {
    readonly response: Response
    readonly body: unknown
    readonly oversized: boolean
}

async function readJsonResponse(response: Response): Promise<JsonResponse> {
    const text = await response.text().catch(() => null)
    if (text === null) return { response, body: null, oversized: false }
    if (text.length > REDDIT_MAX_RESPONSE_BYTES) {
        return { response, body: null, oversized: true }
    }
    try {
        return { response, body: JSON.parse(text) as unknown, oversized: false }
    } catch {
        return { response, body: null, oversized: false }
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

const MAX_ERROR_SUMMARY_LENGTH = 200

function sanitizeErrorSummary(value: string, secret: string | null): string {
    let withoutControls = ''
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        withoutControls += code < 0x20 || code === 0x7f ? ' ' : character
    }
    let cleaned = withoutControls.replace(/\s+/gu, ' ').trim()
    if (secret !== null && secret.length > 0) {
        cleaned = cleaned.split(secret).join('[redacted]')
    }
    return cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH)
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Reddit timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: RedditFetcher, timeoutMs: number): RedditFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

function readRetryAfter(response: Response): string | null {
    const value = response.headers.get('retry-after')
    if (value === null) return null
    const trimmed = value.trim()
    return /^\d+$/u.test(trimmed) ? trimmed : null
}

function rateLimitedFailure(response: Response): RedditOperationFailure {
    const retryAfter = readRetryAfter(response)
    return retryableFailure(
        'rate_limited',
        retryAfter === null
            ? 'Reddit rate-limited the request; retry later'
            : `Reddit rate-limited the request; retry after ${retryAfter} seconds`
    )
}

type RequestStage = 'account' | 'subreddit' | 'publish'

function classifyResponse(input: {
    readonly response: Response
    readonly oversized: boolean
    readonly stage: RequestStage
    readonly secret: string | null
}): RedditOperationFailure {
    const { response, oversized, stage } = input
    const context = stage === 'publish' ? 'publish' : 'read'
    if (oversized) {
        return context === 'publish'
            ? ambiguousFailure('unexpected_response', 'Reddit did not confirm the post outcome')
            : retryableFailure('invalid_response', 'Reddit returned an oversized response')
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'Reddit redirected the request; check the API base URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Reddit redirected the request; check the API base URL'
              )
    }
    if (status === 401) {
        return permanentFailure(
            'authentication_required',
            'Reddit rejected the access token; reconnect the channel'
        )
    }
    if (status === 403) {
        return permanentFailure(
            'forbidden',
            stage === 'subreddit'
                ? 'Reddit denied access to that subreddit; it may be private or the account may not post there'
                : 'Reddit denied permission for this request'
        )
    }
    if (status === 429) {
        return rateLimitedFailure(response)
    }
    if (status === 404) {
        if (stage === 'subreddit') {
            return permanentFailure(
                'invalid_content',
                'Reddit could not find that subreddit; check the name and try again'
            )
        }
        return context === 'publish'
            ? permanentFailure('invalid_content', 'Reddit could not find the requested resource')
            : retryableFailure('provider_failure', 'Reddit could not verify the connection')
    }
    if (status === 400 || status === 413 || status === 422) {
        return permanentFailure(
            context === 'publish' ? 'invalid_content' : 'invalid_request',
            'Reddit rejected the request'
        )
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Reddit did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Reddit could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Reddit did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Reddit returned an unexpected response')
}

function classifyException(error: unknown, stage: RequestStage): RedditOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (stage === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Reddit post request timed out' : 'The Reddit post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Reddit connection request timed out'
            : 'Reddit could not verify the connection'
    )
}

interface SubmitErrorEntry {
    readonly code: string
    readonly message: string | null
}

function readSubmitErrors(body: unknown): readonly SubmitErrorEntry[] | null {
    if (!isRecord(body) || !isRecord(body.json) || !Array.isArray(body.json.errors)) return null
    const entries: SubmitErrorEntry[] = []
    for (const entry of body.json.errors) {
        if (!Array.isArray(entry)) continue
        const code = typeof entry[0] === 'string' ? entry[0].trim() : ''
        if (code.length === 0) continue
        const message = typeof entry[1] === 'string' ? entry[1] : null
        entries.push({ code, message })
    }
    return entries
}

const INVALID_CONTENT_SUBMIT_CODES = new Set([
    'SUBREDDIT_NOEXIST',
    'NO_TEXT',
    'BAD_URL',
    'FLAIR_REQUIRED',
    'BAD_FLAIR_ID',
    'BAD_TITLE',
    'EMPTY_TITLE',
    'TITLE_TOO_LONG',
    'LINK_MISSING_TITLE',
    'NO_TITLE',
    'ALREADY_SUBMITTED',
    'BAD_CAPTCHA',
    'WRONG_LINK',
])

function classifySubmitErrors(
    entries: readonly SubmitErrorEntry[],
    secret: string | null
): RedditOperationFailure {
    const summary = (entry: SubmitErrorEntry): string => {
        if (entry.message === null) return ''
        const cleaned = sanitizeErrorSummary(entry.message, secret)
        return cleaned.length > 0 ? `: ${cleaned}` : ''
    }
    for (const entry of entries) {
        if (entry.code === 'RATELIMIT') {
            return retryableFailure(
                'rate_limited',
                `Reddit rate-limited the post; retry later${summary(entry)}`
            )
        }
    }
    for (const entry of entries) {
        if (entry.code === 'USER_REQUIRED') {
            return permanentFailure(
                'authentication_required',
                'Reddit requires a signed-in account for this request; reconnect the channel'
            )
        }
    }
    for (const entry of entries) {
        if (
            entry.code === 'FORBIDDEN' ||
            entry.code === 'SUBREDDIT_PRIVATE' ||
            entry.code.includes('PRIVATE')
        ) {
            return permanentFailure(
                'forbidden',
                `Reddit denied posting to that subreddit${summary(entry)}`
            )
        }
    }
    for (const entry of entries) {
        if (INVALID_CONTENT_SUBMIT_CODES.has(entry.code)) {
            return permanentFailure(
                'invalid_content',
                `Reddit rejected the post (${entry.code})${summary(entry)}`
            )
        }
    }
    const first = entries[0]!
    return permanentFailure(
        'invalid_content',
        `Reddit rejected the post (${first.code})${summary(first)}`
    )
}

function readPublishedPost(body: unknown): { id: string; url: string | null } | null {
    if (!isRecord(body) || !isRecord(body.json) || !isRecord(body.json.data)) return null
    const id = readNonBlank(body.json.data.name)
    if (id === null) return null
    const rawUrl = readNonBlank(body.json.data.url)
    const url = rawUrl === null ? null : normalizeRedditPermalink(rawUrl)
    return { id, url }
}

function readSubredditAbout(body: unknown): {
    displayName: string | null
    type: string | null
    quarantine: boolean
} | null {
    if (!isRecord(body) || !isRecord(body.data)) return null
    const data = body.data
    return {
        displayName: readNonBlank(data.display_name_prefixed) ?? readNonBlank(data.display_name),
        type: readNonBlank(data.subreddit_type),
        quarantine: data.quarantine === true,
    }
}

export function createRedditPublisher(options: RedditPublisherOptions): RedditPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Reddit fetcher is required')
    }
    let defaultApiBaseUrl: string
    try {
        defaultApiBaseUrl = normalizeRedditApiBaseUrl(options.apiBaseUrl ?? REDDIT_API_BASE_URL)
    } catch {
        throw new TypeError('Reddit API base URL is invalid')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? REDDIT_DEFAULT_TIMEOUT_MS)
    )

    function resolveApiBaseUrl(value: string | undefined): string {
        return value === undefined ? defaultApiBaseUrl : normalizeRedditApiBaseUrl(value)
    }

    async function request(
        apiBaseUrl: string,
        path: string,
        init: RequestInit,
        accessToken: string,
        stage: RequestStage
    ): Promise<JsonResponse | { readonly failure: RedditOperationFailure }> {
        try {
            const response = await fetcher(`${apiBaseUrl}${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    authorization: `Bearer ${accessToken}`,
                    accept: 'application/json',
                    'user-agent': REDDIT_USER_AGENT,
                },
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) {
                return {
                    failure: classifyResponse({
                        response,
                        oversized: parsed.oversized,
                        stage,
                        secret: accessToken,
                    }),
                }
            }
            if (parsed.oversized && stage !== 'publish') {
                return {
                    failure: classifyResponse({
                        response,
                        oversized: true,
                        stage,
                        secret: accessToken,
                    }),
                }
            }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, stage) }
        }
    }

    function normalizeCredentials(
        input: VerifyRedditConnectionInput | PublishRedditPostInput
    ): { accessToken: string; subreddit: string; apiBaseUrl: string } | null {
        try {
            return {
                accessToken: normalizeRedditAccessToken(input.accessToken),
                subreddit: normalizeRedditSubreddit(input.subreddit),
                apiBaseUrl: resolveApiBaseUrl(input.apiBaseUrl),
            }
        } catch {
            return null
        }
    }

    return {
        async verifyConnection(input: VerifyRedditConnectionInput) {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return operationFailure(
                    permanentFailure(
                        'invalid_input',
                        'The Reddit access token, subreddit, or API base URL is invalid'
                    )
                )
            }

            const me = await request(
                credentials.apiBaseUrl,
                '/api/v1/me',
                { method: 'GET' },
                credentials.accessToken,
                'account'
            )
            if ('failure' in me) return operationFailure(me.failure)
            if (!isRecord(me.body)) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Reddit returned an invalid account')
                )
            }
            const username = readNonBlank(me.body.name)
            if (username === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Reddit returned an invalid account')
                )
            }
            const accountId = readNonBlank(me.body.id) ?? username

            const about = await request(
                credentials.apiBaseUrl,
                `/r/${encodeURIComponent(credentials.subreddit)}/about`,
                { method: 'GET' },
                credentials.accessToken,
                'subreddit'
            )
            if ('failure' in about) return operationFailure(about.failure)
            const subreddit = readSubredditAbout(about.body)
            if (subreddit === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Reddit returned an invalid subreddit')
                )
            }
            if (subreddit.quarantine) {
                return operationFailure(
                    permanentFailure(
                        'forbidden',
                        'That subreddit is quarantined on Reddit and cannot receive posts through the API'
                    )
                )
            }
            if (subreddit.type === 'private') {
                return operationFailure(
                    permanentFailure(
                        'forbidden',
                        'That subreddit is private; the connected account cannot post there'
                    )
                )
            }
            if (subreddit.type === 'archived') {
                return operationFailure(
                    permanentFailure('invalid_content', 'That subreddit is archived on Reddit')
                )
            }

            return operationSuccess({
                accountId,
                username,
                subreddit: credentials.subreddit,
                subredditName: subreddit.displayName,
                subredditType: subreddit.type,
            } satisfies RedditConnection)
        },

        async publishPost(input: PublishRedditPostInput): Promise<RedditPublishOutcome> {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return permanentFailure(
                    'invalid_input',
                    'The Reddit access token, subreddit, or API base URL is invalid'
                )
            }
            if (
                typeof input.title !== 'string' ||
                input.title.trim().length === 0 ||
                input.title.length > REDDIT_MAX_TITLE_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Reddit post title is invalid')
            }
            let url: string | null = null
            if (input.url !== undefined) {
                try {
                    url = normalizeRedditLinkUrl(input.url)
                } catch {
                    return permanentFailure('invalid_input', 'The Reddit link URL is invalid')
                }
            }
            let text: string | null = null
            if (url === null) {
                if (
                    typeof input.text !== 'string' ||
                    input.text.trim().length === 0 ||
                    input.text.length > REDDIT_MAX_TEXT_LENGTH
                ) {
                    return permanentFailure(
                        'invalid_input',
                        'The Reddit post text is invalid; enter text or set a link URL'
                    )
                }
                text = input.text
            } else if (input.text !== undefined) {
                if (typeof input.text !== 'string' || input.text.length > REDDIT_MAX_TEXT_LENGTH) {
                    return permanentFailure('invalid_input', 'The Reddit post text is invalid')
                }
                text = input.text.trim().length > 0 ? input.text : null
            }
            let flairId: string | null = null
            if (input.flairId !== undefined) {
                try {
                    flairId = normalizeRedditFlairId(input.flairId)
                } catch {
                    return permanentFailure('invalid_input', 'The Reddit flair ID is invalid')
                }
            }
            if (input.nsfw !== undefined && typeof input.nsfw !== 'boolean') {
                return permanentFailure('invalid_input', 'The Reddit NSFW option is invalid')
            }
            if (input.spoiler !== undefined && typeof input.spoiler !== 'boolean') {
                return permanentFailure('invalid_input', 'The Reddit spoiler option is invalid')
            }

            const params = new URLSearchParams({
                api_type: 'json',
                sr: credentials.subreddit,
                kind: url === null ? 'self' : 'link',
                title: input.title,
                resubmit: 'true',
            })
            if (url !== null) {
                params.set('url', url)
            } else if (text !== null) {
                params.set('text', text)
            }
            if (flairId !== null) params.set('flair_id', flairId)
            if (input.nsfw === true) params.set('nsfw', 'true')
            if (input.spoiler === true) params.set('spoiler', 'true')

            const result = await request(
                credentials.apiBaseUrl,
                '/api/submit',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
                    body: params.toString(),
                },
                credentials.accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure

            const errors = readSubmitErrors(result.body)
            if (errors !== null && errors.length > 0) {
                return classifySubmitErrors(errors, credentials.accessToken)
            }
            if (result.oversized) {
                return ambiguousFailure(
                    'unexpected_response',
                    'Reddit did not confirm the post outcome'
                )
            }
            const published = readPublishedPost(result.body)
            if (published === null) {
                if (!isRecord(result.body)) {
                    return ambiguousFailure(
                        'unexpected_response',
                        'Reddit did not confirm the post'
                    )
                }
                return ambiguousFailure('missing_post_id', 'Reddit returned no post identifier')
            }
            return {
                type: 'published',
                externalId: published.id,
                ...(published.url === null ? {} : { externalUrl: published.url }),
            }
        },
    }
}

export function verifyRedditConnection(
    input: VerifyRedditConnectionInput & {
        readonly fetcher: RedditFetcher
        readonly timeoutMs?: number
    }
): Promise<RedditOperationResult<RedditConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createRedditPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishRedditPost(
    input: PublishRedditPostInput & {
        readonly fetcher: RedditFetcher
        readonly timeoutMs?: number
    }
): Promise<RedditPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createRedditPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPost(rest)
}
