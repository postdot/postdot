import {
    isThreadsMediaUrl,
    isThreadsReplyControl,
    isThreadsUserId,
    normalizeThreadsAccessToken,
    normalizeThreadsMediaUrl,
    normalizeThreadsUserId,
} from './auth'
import {
    THREADS_API_BASE_URL,
    THREADS_DEFAULT_MAX_POLL_ATTEMPTS,
    THREADS_DEFAULT_POLL_INTERVAL_MS,
    THREADS_DEFAULT_TIMEOUT_MS,
    THREADS_MAX_ALT_TEXT_LENGTH,
    THREADS_MAX_MEDIA_ITEMS,
    THREADS_MAX_RESPONSE_BYTES,
    THREADS_MAX_TEXT_LENGTH,
    THREADS_MIN_CAROUSEL_ITEMS,
    type ThreadsConnection,
    type ThreadsContainer,
    type ThreadsContainerState,
    type ThreadsContainerStatus,
    type ThreadsFetcher,
    type ThreadsOperationFailure,
    type ThreadsOperationResult,
    type ThreadsPublishOutcome,
    type ThreadsPublisher,
    type ThreadsPublisherOptions,
    type PublishThreadsPostInput,
    type VerifyThreadsConnectionInput,
} from './contract'

type Stage = 'read' | 'container' | 'publish' | 'poll'

function operationSuccess<Value>(value: Value): ThreadsOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: ThreadsOperationFailure): ThreadsOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<ThreadsOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<ThreadsOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<ThreadsOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<ThreadsOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<ThreadsOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<ThreadsOperationFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function codePointLength(value: string): number {
    return Array.from(value).length
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Threads timeoutMs must be a positive safe integer')
    }
    return value
}

function normalizeNonNegativeInteger(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new TypeError(`Threads ${name} must be a non-negative safe integer`)
    }
    return value
}

function normalizeApiBaseUrl(value: string): string {
    const exact = value.trim().replace(/\/+$/u, '')
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Threads API base URL is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/gu, '').toLowerCase()
    const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
    if (
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new TypeError('Threads API base URL must use HTTPS')
    }
    return exact
}

function withTimeout(
    fetcher: ThreadsFetcher,
    timeoutMs: number,
    callerSignal?: AbortSignal
): ThreadsFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signals = [timeoutSignal]
        if (init?.signal) signals.push(init.signal)
        if (callerSignal) signals.push(callerSignal)
        return fetcher(input, { ...init, signal: AbortSignal.any(signals) })
    }
}

interface MetaErrorInfo {
    readonly code: number | null
    readonly message: string | null
    readonly isTransient: boolean
}

function readMetaError(body: unknown): MetaErrorInfo {
    if (!isRecord(body) || !isRecord(body.error)) {
        return { code: null, message: null, isTransient: false }
    }
    const rawCode = body.error.code
    const code =
        typeof rawCode === 'number' && Number.isSafeInteger(rawCode) && rawCode > 0 ? rawCode : null
    let message: string | null = null
    const rawMessage = body.error.message
    if (typeof rawMessage === 'string') {
        let cleaned = ''
        for (const character of rawMessage) {
            const codePoint = character.codePointAt(0) ?? 0
            cleaned += codePoint < 0x20 || codePoint === 0x7f ? ' ' : character
        }
        const trimmed = cleaned.replace(/\s+/gu, ' ').trim()
        message = trimmed.length > 0 ? trimmed.slice(0, 200) : null
    }
    return { code, message, isTransient: body.error.is_transient === true }
}

function isThrottleCode(code: number): boolean {
    return (
        code === 4 ||
        code === 17 ||
        code === 32 ||
        code === 613 ||
        (code >= 80_001 && code <= 80_014)
    )
}

const PERMISSION_CODES = new Set([10, 200, 283])

function rateLimitedFailure(response: Response): ThreadsOperationFailure {
    const header = response.headers.get('retry-after')?.trim() ?? ''
    if (/^\d+(?:\.\d+)?$/u.test(header)) {
        const ms = Math.ceil(Number(header)) * 1_000
        return retryableFailure(
            'rate_limited',
            `Threads rate-limited the request; retry after ${ms} milliseconds`
        )
    }
    return retryableFailure('rate_limited', 'Threads rate-limited the request; retry later')
}

function classifyResponse(
    response: Response,
    body: unknown,
    stage: Stage
): ThreadsOperationFailure {
    const error = readMetaError(body)
    const status = response.status
    if (error.code === 190 || status === 401) {
        return permanentFailure('unauthorized', 'Threads rejected the access token')
    }
    if (error.code !== null && PERMISSION_CODES.has(error.code)) {
        return permanentFailure('forbidden', 'Threads denied permission for this request')
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'Threads denied permission for this request')
    }
    if (status === 404) {
        return permanentFailure('not_found', 'Threads could not find the requested resource')
    }
    if (status === 429 || (error.code !== null && isThrottleCode(error.code))) {
        return rateLimitedFailure(response)
    }
    if (status >= 300 && status < 400) {
        return permanentFailure('invalid_content', 'Threads redirected the request')
    }
    if (status >= 400 && status < 500) {
        if (stage === 'publish') {
            return permanentFailure(
                'invalid_content',
                error.message === null
                    ? 'Threads rejected the publication'
                    : `Threads rejected the publication: ${error.message}`
            )
        }
        return permanentFailure(
            'invalid_content',
            error.message === null
                ? 'Threads rejected the request'
                : `Threads rejected the request: ${error.message}`
        )
    }
    if (status >= 500 || error.isTransient) {
        if (stage === 'publish') {
            return ambiguousFailure('provider_failure', 'Threads did not confirm the post outcome')
        }
        return retryableFailure('provider_failure', 'Threads returned a server failure')
    }
    return stage === 'publish'
        ? ambiguousFailure('unexpected_response', 'Threads did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Threads returned an unexpected response')
}

function classifyException(error: unknown, stage: Stage): ThreadsOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (stage === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort
                ? 'The Threads publish request timed out'
                : 'The Threads post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The Threads request timed out' : 'Threads could not complete the request'
    )
}

const containerStatuses = new Map<string, ThreadsContainerStatus>([
    ['IN_PROGRESS', 'in_progress'],
    ['FINISHED', 'finished'],
    ['ERROR', 'error'],
    ['EXPIRED', 'expired'],
])

function oversizedResponse(response: Response): boolean {
    const header = response.headers.get('content-length')
    if (header === null) return false
    const value = Number(header.trim())
    return Number.isFinite(value) && value > THREADS_MAX_RESPONSE_BYTES
}

export function createThreadsPublisher(options: ThreadsPublisherOptions): ThreadsPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Threads fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? THREADS_DEFAULT_TIMEOUT_MS),
        options.signal
    )
    const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? THREADS_API_BASE_URL)
    const pollIntervalMs = normalizeNonNegativeInteger(
        options.pollIntervalMs ?? THREADS_DEFAULT_POLL_INTERVAL_MS,
        'pollIntervalMs'
    )
    const maxPollAttempts = normalizeNonNegativeInteger(
        options.maxPollAttempts ?? THREADS_DEFAULT_MAX_POLL_ATTEMPTS,
        'maxPollAttempts'
    )
    const sleep =
        options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))

    async function request(
        path: string,
        init: RequestInit,
        accessToken: string,
        stage: Stage
    ): Promise<{ readonly body: unknown } | { readonly failure: ThreadsOperationFailure }> {
        let response: Response
        try {
            response = await fetcher(`${apiBaseUrl}/${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    authorization: `Bearer ${accessToken}`,
                    accept: 'application/json',
                    'user-agent': 'Postdot/0.1',
                },
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
            })
        } catch (error) {
            return { failure: classifyException(error, stage) }
        }
        if (oversizedResponse(response)) {
            return {
                failure:
                    stage === 'publish'
                        ? ambiguousFailure(
                              'unexpected_response',
                              'Threads returned an oversized response'
                          )
                        : retryableFailure(
                              'invalid_response',
                              'Threads returned an oversized response'
                          ),
            }
        }
        const body: unknown = await response.json().catch(() => null)
        if (!response.ok || readMetaError(body).code !== null) {
            return { failure: classifyResponse(response, body, stage) }
        }
        return { body }
    }

    function normalizeToken(value: string): string | null {
        try {
            return normalizeThreadsAccessToken(value)
        } catch {
            return null
        }
    }

    async function readStatus(
        accessToken: string,
        containerId: string
    ): Promise<ThreadsOperationResult<ThreadsContainerState>> {
        const query = new URLSearchParams({ fields: 'id,status' })
        const result = await request(
            `${containerId}?${query}`,
            { method: 'GET' },
            accessToken,
            'poll'
        )
        if ('failure' in result) return operationFailure(result.failure)
        if (!isRecord(result.body)) {
            return operationFailure(
                retryableFailure(
                    'invalid_response',
                    'Threads returned an unreadable container status'
                )
            )
        }
        const rawStatus = result.body.status ?? result.body.status_code
        const status = typeof rawStatus === 'string' ? containerStatuses.get(rawStatus) : undefined
        if (status === undefined) {
            return operationFailure(
                retryableFailure('invalid_response', 'Threads returned an unknown container status')
            )
        }
        return operationSuccess({ containerId, status })
    }

    async function waitUntilFinished(
        accessToken: string,
        containerId: string
    ): Promise<ThreadsOperationResult<ThreadsContainerState>> {
        let last = await readStatus(accessToken, containerId)
        let attempts = 1
        while (last.kind === 'success' && last.value.status === 'in_progress') {
            if (attempts >= maxPollAttempts) {
                return operationFailure(
                    retryableFailure(
                        'container_not_ready',
                        'The Threads media container is still preparing'
                    )
                )
            }
            if (pollIntervalMs > 0) await sleep(pollIntervalMs)
            last = await readStatus(accessToken, containerId)
            attempts += 1
        }
        if (last.kind === 'success' && last.value.status === 'error') {
            return operationFailure(
                permanentFailure('invalid_content', 'Threads could not prepare the media container')
            )
        }
        if (last.kind === 'success' && last.value.status === 'expired') {
            return operationFailure(
                permanentFailure('invalid_content', 'The Threads media container expired')
            )
        }
        return last
    }

    const publisher: ThreadsPublisher = {
        async verifyConnection(input: VerifyThreadsConnectionInput) {
            const accessToken = normalizeToken(input.accessToken)
            if (accessToken === null) {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Threads access token is invalid')
                )
            }
            const query = new URLSearchParams({
                fields: 'id,username,name,threads_profile_picture_url',
            })
            const result = await request(`me?${query}`, { method: 'GET' }, accessToken, 'read')
            if ('failure' in result) return operationFailure(result.failure)
            if (!isRecord(result.body) || !isThreadsUserId(result.body.id)) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Threads returned an invalid account')
                )
            }
            const username = readNonBlank(result.body.username)
            if (username === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Threads returned an invalid account')
                )
            }
            const picture = result.body.threads_profile_picture_url
            return operationSuccess({
                accountId: result.body.id,
                username,
                name: readNonBlank(result.body.name),
                profilePictureUrl:
                    typeof picture === 'string' && isThreadsMediaUrl(picture) ? picture : null,
            } satisfies ThreadsConnection)
        },

        async createContainer(input) {
            const accessToken = normalizeToken(input.accessToken)
            if (
                accessToken === null ||
                !isThreadsUserId(input.userId) ||
                (input.replyControl !== undefined && !isThreadsReplyControl(input.replyControl)) ||
                (input.text !== undefined &&
                    (typeof input.text !== 'string' ||
                        codePointLength(input.text) > THREADS_MAX_TEXT_LENGTH)) ||
                (input.altText !== undefined &&
                    (typeof input.altText !== 'string' ||
                        codePointLength(input.altText) > THREADS_MAX_ALT_TEXT_LENGTH))
            ) {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Threads container input is invalid')
                )
            }
            const bodyParams = new URLSearchParams({ media_type: input.mediaType })
            if (input.text !== undefined && input.text !== '') bodyParams.set('text', input.text)
            if (input.imageUrl !== undefined) {
                if (!isThreadsMediaUrl(input.imageUrl)) {
                    return operationFailure(
                        permanentFailure('invalid_input', 'The Threads image URL is invalid')
                    )
                }
                bodyParams.set('image_url', normalizeThreadsMediaUrl(input.imageUrl))
            }
            if (input.videoUrl !== undefined) {
                if (!isThreadsMediaUrl(input.videoUrl)) {
                    return operationFailure(
                        permanentFailure('invalid_input', 'The Threads video URL is invalid')
                    )
                }
                bodyParams.set('video_url', normalizeThreadsMediaUrl(input.videoUrl))
            }
            if (input.altText !== undefined && input.altText !== '')
                bodyParams.set('alt_text', input.altText)
            if (input.children !== undefined) bodyParams.set('children', input.children.join(','))
            if (input.isCarouselItem === true) bodyParams.set('is_carousel_item', 'true')
            if (input.replyControl !== undefined)
                bodyParams.set('reply_control', input.replyControl)

            const result = await request(
                `${input.userId}/threads`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body: bodyParams,
                },
                accessToken,
                'container'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const containerId = isRecord(result.body) ? result.body.id : null
            if (typeof containerId !== 'string' || !/^[1-9]\d{0,63}$/u.test(containerId)) {
                return operationFailure(
                    ambiguousFailure(
                        'missing_container_id',
                        'Threads returned no container identifier'
                    )
                )
            }
            return operationSuccess({ containerId } satisfies ThreadsContainer)
        },

        async readContainerStatus(input) {
            const accessToken = normalizeToken(input.accessToken)
            if (
                accessToken === null ||
                typeof input.containerId !== 'string' ||
                !/^[1-9]\d{0,63}$/u.test(input.containerId)
            ) {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Threads container input is invalid')
                )
            }
            return readStatus(accessToken, input.containerId)
        },

        async publishContainer(input) {
            const accessToken = normalizeToken(input.accessToken)
            if (
                accessToken === null ||
                !isThreadsUserId(input.userId) ||
                typeof input.containerId !== 'string' ||
                !/^[1-9]\d{0,63}$/u.test(input.containerId)
            ) {
                return permanentFailure('invalid_input', 'The Threads publication input is invalid')
            }
            const result = await request(
                `${input.userId}/threads_publish`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({ creation_id: input.containerId }),
                },
                accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            const mediaId = isRecord(result.body) ? result.body.id : null
            if (
                typeof mediaId !== 'string' ||
                !/^[1-9]\d{0,63}$/u.test(mediaId) ||
                mediaId === input.containerId
            ) {
                return ambiguousFailure(
                    'missing_post_id',
                    'Threads returned no published post identifier'
                )
            }
            return { type: 'published', externalId: mediaId }
        },

        async publishPost(input: PublishThreadsPostInput): Promise<ThreadsPublishOutcome> {
            const accessToken = normalizeToken(input.accessToken)
            const media = input.media ?? []
            const text = input.text
            if (
                accessToken === null ||
                !isThreadsUserId(input.userId) ||
                (input.replyControl !== undefined && !isThreadsReplyControl(input.replyControl)) ||
                (text !== undefined &&
                    (typeof text !== 'string' ||
                        (text.trim().length === 0 && media.length === 0) ||
                        codePointLength(text) > THREADS_MAX_TEXT_LENGTH)) ||
                (text === undefined && media.length === 0) ||
                media.length > THREADS_MAX_MEDIA_ITEMS ||
                media.some(
                    item =>
                        (item.kind !== 'image' && item.kind !== 'video') ||
                        !isThreadsMediaUrl(item.url) ||
                        (item.altText !== undefined &&
                            (typeof item.altText !== 'string' ||
                                codePointLength(item.altText) > THREADS_MAX_ALT_TEXT_LENGTH))
                )
            ) {
                return permanentFailure('invalid_input', 'The Threads post input is invalid')
            }
            const userId = normalizeThreadsUserId(input.userId)
            const replyControl = input.replyControl

            async function createAndWait(
                containerInput: Parameters<ThreadsPublisher['createContainer']>[0]
            ): Promise<ThreadsOperationResult<ThreadsContainer>> {
                const created = await publisher.createContainer(containerInput)
                if (created.kind === 'failure') return created
                const waited = await waitUntilFinished(accessToken!, created.value.containerId)
                if (waited.kind === 'failure') return operationFailure(waited.outcome)
                return created
            }

            let containerId: string
            if (media.length === 0) {
                const created = await publisher.createContainer({
                    userId,
                    accessToken,
                    mediaType: 'TEXT',
                    text: text ?? '',
                    ...(replyControl === undefined ? {} : { replyControl }),
                })
                if (created.kind === 'failure') return created.outcome
                containerId = created.value.containerId
            } else if (media.length === 1) {
                const item = media[0]!
                const created = await createAndWait({
                    userId,
                    accessToken,
                    mediaType: item.kind === 'image' ? 'IMAGE' : 'VIDEO',
                    ...(item.kind === 'image' ? { imageUrl: item.url } : { videoUrl: item.url }),
                    ...(text === undefined || text.trim().length === 0 ? {} : { text }),
                    ...(item.altText === undefined ? {} : { altText: item.altText }),
                    ...(replyControl === undefined ? {} : { replyControl }),
                })
                if (created.kind === 'failure') return created.outcome
                containerId = created.value.containerId
            } else {
                if (media.length < THREADS_MIN_CAROUSEL_ITEMS) {
                    return permanentFailure(
                        'invalid_input',
                        'The Threads carousel input is invalid'
                    )
                }
                const children: string[] = []
                for (const item of media) {
                    const created = await createAndWait({
                        userId,
                        accessToken,
                        mediaType: item.kind === 'image' ? 'IMAGE' : 'VIDEO',
                        ...(item.kind === 'image'
                            ? { imageUrl: item.url }
                            : { videoUrl: item.url }),
                        ...(item.altText === undefined ? {} : { altText: item.altText }),
                        isCarouselItem: true,
                    })
                    if (created.kind === 'failure') return created.outcome
                    children.push(created.value.containerId)
                }
                const created = await createAndWait({
                    userId,
                    accessToken,
                    mediaType: 'CAROUSEL',
                    children,
                    ...(text === undefined || text.trim().length === 0 ? {} : { text }),
                    ...(replyControl === undefined ? {} : { replyControl }),
                })
                if (created.kind === 'failure') return created.outcome
                containerId = created.value.containerId
            }

            return publisher.publishContainer({ userId, accessToken, containerId })
        },
    }
    return publisher
}

export function verifyThreadsConnection(
    input: VerifyThreadsConnectionInput & {
        readonly fetcher: ThreadsFetcher
        readonly timeoutMs?: number
    }
): Promise<ThreadsOperationResult<ThreadsConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createThreadsPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishThreadsPost(
    input: PublishThreadsPostInput & {
        readonly fetcher: ThreadsFetcher
        readonly timeoutMs?: number
    }
): Promise<ThreadsPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createThreadsPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPost(rest)
}
