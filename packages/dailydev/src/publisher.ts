import {
    DAILYDEV_API_BASE_URL,
    DAILYDEV_DEFAULT_TIMEOUT_MS,
    DAILYDEV_MAX_BODY_LENGTH,
    DAILYDEV_MAX_COMMENTARY_LENGTH,
    DAILYDEV_MAX_SQUADS_LIMIT,
    DAILYDEV_MAX_TITLE_LENGTH,
    type DailydevAnalyticsResult,
    type DailydevFetcher,
    type DailydevOperationFailure,
    type DailydevOperationResult,
    type DailydevPostAnalytics,
    type DailydevProfile,
    type DailydevPublishOutcome,
    type DailydevPublisher,
    type DailydevPublisherOptions,
    type DailydevSquad,
    type DailydevSquadPage,
    type PublishDailydevPostInput,
} from './contract'
import { isDailydevId, normalizeDailydevHttpUrl } from './profile'

const MAX_ERROR_REASON_LENGTH = 300
const MAX_RETRY_AFTER_MS = 31 * 24 * 60 * 60 * 1_000

function operationSuccess<Value>(value: Value): DailydevOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: DailydevOperationFailure): DailydevOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<DailydevOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string,
    retryAfterMs?: number
): Extract<DailydevOperationFailure, { readonly type: 'retryable_failure' }> {
    return {
        type: 'retryable_failure',
        effectOccurred: false,
        code,
        errorMessage,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    }
}

function permanentFailure(
    code: Extract<DailydevOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<DailydevOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<DailydevOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string,
    pendingId?: string
): Extract<DailydevOperationFailure, { readonly type: 'ambiguous' }> {
    return {
        type: 'ambiguous',
        code,
        errorMessage,
        ...(pendingId === undefined ? {} : { pendingId }),
    }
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

function readNonNegativeInt(value: unknown): number | null {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function readHttpUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.trim().length === 0) return null
    return normalizeDailydevHttpUrl(value)
}

function sanitizeErrorText(raw: string, apiKey: string): string {
    let cleaned = raw
    if (apiKey.length > 0) {
        cleaned = cleaned.split(apiKey).join('[redacted]')
    }
    cleaned = cleaned
        .replaceAll(/Bearer\s+\S+/gi, 'Bearer [redacted]')
        .replaceAll(/\s+/g, ' ')
        .trim()
    if (cleaned.length > MAX_ERROR_REASON_LENGTH) {
        return `${cleaned.slice(0, MAX_ERROR_REASON_LENGTH - 1)}…`
    }
    return cleaned
}

function readErrorReason(body: unknown, apiKey: string): string | null {
    if (!isRecord(body)) return null
    const raw = readNonBlank(body.message) ?? readNonBlank(body.error)
    if (raw === null) return null
    const cleaned = sanitizeErrorText(raw, apiKey)
    return cleaned.length > 0 ? cleaned : null
}

function parseRetryAfterMs(response: Response, body: unknown, nowMs: number): number | undefined {
    const header = response.headers.get('retry-after')?.trim()
    if (header !== undefined && header.length > 0) {
        const seconds = Number(header)
        if (Number.isFinite(seconds) && seconds > 0) {
            return Math.min(Math.ceil(seconds * 1_000), MAX_RETRY_AFTER_MS)
        }
        const dateMs = Date.parse(header)
        if (Number.isFinite(dateMs) && dateMs > nowMs) {
            return Math.min(dateMs - nowMs, MAX_RETRY_AFTER_MS)
        }
    }
    if (isRecord(body)) {
        const seconds = body.retryAfter
        if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
            return Math.min(Math.ceil(seconds * 1_000), MAX_RETRY_AFTER_MS)
        }
    }
    return undefined
}

function readDailydevProfile(value: unknown): DailydevProfile | null {
    if (!isRecord(value)) return null
    const id = readNonBlank(value.id)
    if (id === null || !isDailydevId(id)) return null
    const username = readNonBlank(value.username)
    const name = readNonBlank(value.name) ?? username ?? id
    return {
        id,
        name,
        username,
        permalink: readHttpUrl(value.permalink),
        image: readHttpUrl(value.image),
    }
}

function readDailydevSquad(value: unknown): DailydevSquad | null {
    if (!isRecord(value) || !isRecord(value.squad)) return null
    const squad = value.squad
    const id = readNonBlank(squad.id)
    if (id === null || !isDailydevId(id)) return null
    const name = readNonBlank(squad.name) ?? readNonBlank(squad.handle) ?? id
    const features = isRecord(squad.features) ? squad.features : null
    const apiPosting =
        features && typeof features.apiPosting === 'boolean' ? features.apiPosting : null
    return {
        id,
        name,
        handle: readNonBlank(squad.handle),
        permalink: readHttpUrl(squad.permalink),
        image: readHttpUrl(squad.image),
        role: readNonBlank(value.role),
        apiPosting,
    }
}

function readDailydevSquadPage(value: unknown): DailydevSquadPage | null {
    if (!isRecord(value) || !Array.isArray(value.data)) return null
    const squads: DailydevSquad[] = []
    for (const item of value.data) {
        const squad = readDailydevSquad(item)
        if (squad !== null) squads.push(squad)
    }
    const pagination = isRecord(value.pagination) ? value.pagination : null
    const hasNextPage = pagination?.hasNextPage === true
    const cursor = pagination ? readNonBlank(pagination.cursor) : null
    return { squads, hasNextPage, cursor }
}

function readDailydevPostAnalytics(value: unknown, postId: string): DailydevPostAnalytics | null {
    if (!isRecord(value) || !isRecord(value.data)) return null
    const data = value.data
    const impressions = readNonNegativeInt(data.impressions)
    const reach = readNonNegativeInt(data.reach)
    const clicks = readNonNegativeInt(data.clicks)
    const upvotes = readNonNegativeInt(data.upvotes)
    const comments = readNonNegativeInt(data.comments)
    const bookmarks = readNonNegativeInt(data.bookmarks)
    const shares = readNonNegativeInt(data.shares)
    if (
        impressions === null ||
        reach === null ||
        clicks === null ||
        upvotes === null ||
        comments === null ||
        bookmarks === null ||
        shares === null
    ) {
        return null
    }
    const limitedReachReason = readNonBlank(data.limitedReachReason)
    return {
        postId,
        impressions,
        reach,
        clicks,
        upvotes,
        comments,
        bookmarks,
        shares,
        limitedReachReason,
    }
}

function normalizeBaseUrl(value: string): URL {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new TypeError('daily.dev base URL must use HTTP or HTTPS')
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw new TypeError('daily.dev base URL must not contain credentials')
    }
    return url
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('daily.dev timeoutMs must be a positive safe integer')
    }
    return value
}

export function normalizeDailydevApiKey(value: string): string {
    const key = value.trim()
    if (key.length === 0 || /\s/.test(key)) {
        throw new TypeError('daily.dev token must not be blank or contain whitespace')
    }
    return key
}

function withTimeout(fetcher: DailydevFetcher, timeoutMs: number): DailydevFetcher {
    return async (input, init) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            return await fetcher(input, { ...init, signal: controller.signal })
        } finally {
            clearTimeout(timer)
        }
    }
}

function buildHeaders(apiKey: string): Headers {
    const headers = new Headers()
    headers.set('accept', 'application/json')
    headers.set('authorization', `Bearer ${apiKey}`)
    headers.set('user-agent', 'Postdot/0.1')
    return headers
}

function classifyResponse(
    response: Response,
    body: unknown,
    apiKey: string,
    nowMs: number,
    context: 'read' | 'publish'
): DailydevOperationFailure {
    const reason = readErrorReason(body, apiKey)
    if (response.status === 401) {
        return permanentFailure('authentication_required', 'daily.dev rejected the API token')
    }
    if (response.status === 403) {
        return permanentFailure(
            'forbidden',
            reason === null
                ? 'daily.dev rejected the token permissions'
                : `daily.dev refused: ${reason}`
        )
    }
    if (response.status === 404) {
        return permanentFailure(
            'not_found',
            reason === null
                ? 'daily.dev could not find the destination'
                : `daily.dev refused: ${reason}`
        )
    }
    if (response.status === 429) {
        const retryAfterMs = parseRetryAfterMs(response, body, nowMs)
        return retryableFailure(
            'rate_limited',
            reason === null
                ? 'daily.dev rate-limited the request'
                : `daily.dev rate-limited: ${reason}`,
            retryAfterMs
        )
    }
    if (response.status === 400 || response.status === 422) {
        return permanentFailure(
            'invalid_request',
            reason === null ? 'daily.dev rejected the request' : `daily.dev rejected: ${reason}`
        )
    }
    if (response.status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'daily.dev did not confirm the post outcome')
            : retryableFailure('provider_failure', 'daily.dev could not complete the request')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'daily.dev did not confirm the post outcome')
        : retryableFailure('provider_failure', 'daily.dev returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): DailydevOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort
                ? 'The daily.dev post request timed out'
                : 'The daily.dev post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The daily.dev request timed out' : 'daily.dev could not be reached'
    )
}

function mergeHeaders(extra: RequestInit['headers'], auth: Headers): Headers {
    const headers = new Headers(extra)
    for (const [name, value] of auth.entries()) headers.set(name, value)
    return headers
}

export function createDailydevPublisher(options: DailydevPublisherOptions = {}): DailydevPublisher {
    const baseUrl = normalizeBaseUrl(options.baseUrl ?? DAILYDEV_API_BASE_URL)
    const fetcher = withTimeout(
        options.fetcher ?? globalThis.fetch,
        normalizeTimeout(options.timeoutMs ?? DAILYDEV_DEFAULT_TIMEOUT_MS)
    )
    const now = options.now ?? Date.now
    const base = baseUrl.toString().replace(/\/$/, '')

    async function request(
        path: string,
        init: RequestInit,
        apiKey: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: DailydevOperationFailure }> {
        try {
            const response = await fetcher(`${base}${path}`, {
                ...init,
                credentials: 'omit',
                redirect: 'error',
                headers: mergeHeaders(init.headers, buildHeaders(apiKey)),
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) {
                return { failure: classifyResponse(response, parsed.body, apiKey, now(), context) }
            }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    return {
        async getProfile(apiKey) {
            let normalizedKey: string
            try {
                normalizedKey = normalizeDailydevApiKey(apiKey)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The daily.dev token is invalid')
                )
            }

            const result = await request('/profile/', { method: 'GET' }, normalizedKey, 'read')
            if ('failure' in result) return operationFailure(result.failure)
            const profile = readDailydevProfile(result.body)
            return profile === null
                ? operationFailure(
                      retryableFailure('provider_failure', 'daily.dev returned an invalid profile')
                  )
                : operationSuccess(profile)
        },

        async listSquads(apiKey, squadOptions = {}) {
            let normalizedKey: string
            try {
                normalizedKey = normalizeDailydevApiKey(apiKey)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The daily.dev token is invalid')
                )
            }

            const limit = Math.min(
                Math.max(1, Math.trunc(squadOptions.limit ?? DAILYDEV_MAX_SQUADS_LIMIT)),
                DAILYDEV_MAX_SQUADS_LIMIT
            )
            const query = new URLSearchParams({ limit: String(limit) })
            if (squadOptions.cursor !== undefined && squadOptions.cursor.trim().length > 0) {
                query.set('cursor', squadOptions.cursor.trim())
            }

            const result = await request(
                `/squads/?${query.toString()}`,
                { method: 'GET' },
                normalizedKey,
                'read'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const page = readDailydevSquadPage(result.body)
            return page === null
                ? operationFailure(
                      retryableFailure(
                          'provider_failure',
                          'daily.dev returned an invalid squad list'
                      )
                  )
                : operationSuccess(page)
        },

        async getPostAnalytics(input): Promise<DailydevAnalyticsResult> {
            let normalizedKey: string
            try {
                normalizedKey = normalizeDailydevApiKey(input.apiKey)
            } catch {
                return {
                    kind: 'failure',
                    outcome: permanentFailure(
                        'invalid_input',
                        'The daily.dev analytics request is invalid'
                    ),
                }
            }
            const postId = readNonBlank(input.postId)
            if (postId === null || !isDailydevId(postId)) {
                return {
                    kind: 'failure',
                    outcome: permanentFailure(
                        'invalid_input',
                        'The daily.dev post identifier is invalid'
                    ),
                }
            }

            const result = await request(
                `/posts/${encodeURIComponent(postId)}/analytics`,
                { method: 'GET' },
                normalizedKey,
                'read'
            )
            if ('failure' in result) {
                // daily.dev returns 404 when analytics are not ready yet — never treat that as zero.
                if (
                    result.failure.type === 'permanent_failure' &&
                    result.failure.code === 'not_found'
                ) {
                    return { kind: 'not_ready' }
                }
                return { kind: 'failure', outcome: result.failure }
            }
            const analytics = readDailydevPostAnalytics(result.body, postId)
            return analytics === null
                ? {
                      kind: 'failure',
                      outcome: retryableFailure(
                          'invalid_response',
                          'daily.dev returned invalid post analytics'
                      ),
                  }
                : { kind: 'success', value: analytics }
        },

        async publishPost(input: PublishDailydevPostInput): Promise<DailydevPublishOutcome> {
            let apiKey: string
            try {
                apiKey = normalizeDailydevApiKey(input.apiKey)
            } catch {
                return permanentFailure('invalid_input', 'The daily.dev token is invalid')
            }

            const destination = input.destination
            if (!isDailydevId(destination.id)) {
                return permanentFailure(
                    'invalid_input',
                    'The daily.dev destination identifier is invalid'
                )
            }

            let payload: Record<string, string>
            if (input.url !== undefined) {
                if (
                    input.title !== undefined ||
                    input.content !== undefined ||
                    input.imageUrl !== undefined
                ) {
                    return permanentFailure(
                        'invalid_input',
                        'A daily.dev post must be either a shared link or a written post'
                    )
                }
                const normalizedUrl = normalizeDailydevHttpUrl(input.url)
                if (normalizedUrl === null) {
                    return permanentFailure('invalid_input', 'The daily.dev link URL is invalid')
                }
                if (
                    input.commentary !== undefined &&
                    (input.commentary.trim().length === 0 ||
                        input.commentary.length > DAILYDEV_MAX_COMMENTARY_LENGTH)
                ) {
                    return permanentFailure(
                        'invalid_input',
                        'The daily.dev link commentary is invalid'
                    )
                }
                payload = {
                    url: normalizedUrl,
                    ...(input.commentary === undefined ? {} : { commentary: input.commentary }),
                }
            } else {
                if (
                    input.title === undefined ||
                    input.title.trim().length === 0 ||
                    input.title.length > DAILYDEV_MAX_TITLE_LENGTH
                ) {
                    return permanentFailure('invalid_input', 'The daily.dev post title is invalid')
                }
                if (
                    input.content !== undefined &&
                    (input.content.trim().length === 0 ||
                        input.content.length > DAILYDEV_MAX_BODY_LENGTH)
                ) {
                    return permanentFailure(
                        'invalid_input',
                        'The daily.dev post content is invalid'
                    )
                }
                let imageUrl: string | undefined
                if (input.imageUrl !== undefined) {
                    const normalized = normalizeDailydevHttpUrl(input.imageUrl)
                    if (normalized === null) {
                        return permanentFailure(
                            'invalid_input',
                            'The daily.dev cover image URL is invalid'
                        )
                    }
                    imageUrl = normalized
                }
                payload = {
                    title: input.title,
                    ...(input.content === undefined ? {} : { content: input.content }),
                    ...(imageUrl === undefined ? {} : { imageUrl }),
                }
            }

            const path =
                destination.type === 'channel'
                    ? `/squads/${encodeURIComponent(destination.id)}/posts`
                    : '/profile/posts'

            const result = await request(
                path,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(payload),
                },
                apiKey,
                'publish'
            )
            if ('failure' in result) return result.failure

            if (!isRecord(result.body) || !isRecord(result.body.data)) {
                return ambiguousFailure(
                    'missing_post_id',
                    'daily.dev returned no post confirmation'
                )
            }
            const data = result.body.data
            const id = readNonBlank(data.id)
            if (id === null) {
                return ambiguousFailure('missing_post_id', 'daily.dev returned no post identifier')
            }
            if (data.status === 'pending') {
                return ambiguousFailure(
                    'pending_moderation',
                    `Submitted to daily.dev and waiting for moderator approval (pending item ${id}). Check daily.dev before resending.`,
                    id
                )
            }
            if (data.status !== 'published') {
                return ambiguousFailure(
                    'unexpected_response',
                    'daily.dev returned an unexpected post status'
                )
            }
            const externalUrl = readHttpUrl(data.url)
            return {
                type: 'published',
                externalId: id,
                ...(externalUrl === null ? {} : { externalUrl }),
            }
        },
    }
}
