import {
    normalizePinterestAccessToken,
    normalizePinterestBoardId,
    normalizePinterestImageUrl,
    normalizePinterestLinkUrl,
    redactPinterestSecret,
} from './auth'
import {
    PINTEREST_API_BASE_URL,
    PINTEREST_DEFAULT_TIMEOUT_MS,
    PINTEREST_MAX_ALT_TEXT_LENGTH,
    PINTEREST_MAX_BASE64_LENGTH,
    PINTEREST_MAX_DESCRIPTION_LENGTH,
    PINTEREST_MAX_IMAGES,
    PINTEREST_MAX_RESPONSE_BYTES,
    PINTEREST_MAX_TITLE_LENGTH,
    type PinterestConnection,
    type PinterestFetcher,
    type PinterestMediaSource,
    type PinterestOperationFailure,
    type PinterestOperationResult,
    type PinterestPublisher,
    type PinterestPublisherOptions,
    type PinterestPublishOutcome,
    type PublishPinterestPinInput,
    type VerifyPinterestConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): PinterestOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: PinterestOperationFailure): PinterestOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<PinterestOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<PinterestOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<PinterestOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<PinterestOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<PinterestOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<PinterestOperationFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/**
 * Read a JSON body with a hard byte cap so an oversized provider response
 * cannot exhaust memory. Bodies that exceed the cap decode to `null`, which
 * callers classify as an invalid or unexpected response.
 */
export async function readPinterestJsonCapped(
    response: Response,
    maxBytes: number = PINTEREST_MAX_RESPONSE_BYTES
): Promise<unknown> {
    try {
        if (response.body === null) {
            const text = await response.text()
            if (new TextEncoder().encode(text).byteLength > maxBytes) return null
            return text.length === 0 ? null : (JSON.parse(text) as unknown)
        }
        const reader = response.body.getReader()
        const chunks: Uint8Array[] = []
        let total = 0
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined)
                return null
            }
            chunks.push(value)
        }
        const joined = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
            joined.set(chunk, offset)
            offset += chunk.byteLength
        }
        const text = new TextDecoder().decode(joined)
        return text.length === 0 ? null : (JSON.parse(text) as unknown)
    } catch {
        return null
    }
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Pinterest timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: PinterestFetcher, timeoutMs: number): PinterestFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

const MAX_ERROR_SUMMARY_LENGTH = 200

function readErrorSummary(body: unknown, secret: string): string | null {
    if (!isRecord(body)) return null
    const message = body.message
    if (typeof message !== 'string') return null
    let withoutControls = ''
    for (const character of message) {
        const code = character.codePointAt(0) ?? 0
        withoutControls += code < 0x20 || code === 0x7f ? ' ' : character
    }
    const cleaned = redactPinterestSecret(withoutControls, secret).replace(/\s+/gu, ' ').trim()
    return cleaned.length > 0 ? cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH) : null
}

function invalidContentFailure(body: unknown, secret: string): PinterestOperationFailure {
    const summary = readErrorSummary(body, secret)
    return permanentFailure(
        'invalid_content',
        summary === null
            ? 'Pinterest rejected the pin content'
            : `Pinterest rejected the pin content: ${summary}`
    )
}

function readRetryAfterMs(response: Response): number | null {
    const header = response.headers.get('retry-after')
    if (header === null) return null
    const trimmed = header.trim()
    if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
        const seconds = Number(trimmed)
        if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds) * 1_000
    }
    const dateMs = Date.parse(trimmed)
    if (Number.isFinite(dateMs)) {
        const delay = dateMs - Date.now()
        return delay > 0 ? delay : 0
    }
    return null
}

function rateLimitedFailure(response: Response): PinterestOperationFailure {
    const retryAfterMs = readRetryAfterMs(response)
    return retryableFailure(
        'rate_limited',
        retryAfterMs === null
            ? 'Pinterest rate-limited the request; retry later'
            : `Pinterest rate-limited the request; retry after ${retryAfterMs} milliseconds`
    )
}

function classifyResponse(
    response: Response,
    body: unknown,
    secret: string,
    context: 'read' | 'publish'
): PinterestOperationFailure {
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_content',
                  'Pinterest redirected the request; check the pin content'
              )
            : retryableFailure(
                  'provider_failure',
                  'Pinterest redirected the request; check the connection'
              )
    }
    if (status === 401) {
        return permanentFailure('unauthorized', 'Pinterest rejected the access token')
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'Pinterest denied permission for this request')
    }
    if (status === 404) {
        return permanentFailure('not_found', 'Pinterest could not find the requested resource')
    }
    if (status === 429) {
        return rateLimitedFailure(response)
    }
    if (status === 400 || status === 409 || status === 413 || status === 422) {
        return context === 'publish'
            ? invalidContentFailure(body, secret)
            : permanentFailure(
                  'invalid_request',
                  (() => {
                      const summary = readErrorSummary(body, secret)
                      return summary === null
                          ? 'Pinterest rejected the request'
                          : `Pinterest rejected the request: ${summary}`
                  })()
              )
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Pinterest did not confirm the pin outcome')
            : retryableFailure('provider_failure', 'Pinterest could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Pinterest did not confirm the pin outcome')
        : retryableFailure('provider_failure', 'Pinterest returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): PinterestOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Pinterest pin request timed out' : 'The Pinterest pin outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Pinterest connection request timed out'
            : 'Pinterest could not verify the connection'
    )
}

function isValidTitle(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        value.length <= PINTEREST_MAX_TITLE_LENGTH
    )
}

function isValidBoundedText(value: string | undefined, maxLength: number): boolean {
    return value === undefined || (value.length <= maxLength && value.trim().length > 0)
}

function normalizeMediaSource(media: PinterestMediaSource): Record<string, unknown> | null {
    if (!isRecord(media)) return null
    if (media.kind === 'image_url') {
        if (typeof media.url !== 'string') return null
        try {
            return { source_type: 'image_url', url: normalizePinterestImageUrl(media.url) }
        } catch {
            return null
        }
    }
    if (media.kind === 'multiple_image_urls') {
        if (
            !Array.isArray(media.urls) ||
            media.urls.length === 0 ||
            media.urls.length > PINTEREST_MAX_IMAGES ||
            media.urls.some(url => typeof url !== 'string')
        ) {
            return null
        }
        try {
            return {
                source_type: 'multiple_image_urls',
                items: (media.urls as string[]).map(url => ({
                    url: normalizePinterestImageUrl(url),
                })),
            }
        } catch {
            return null
        }
    }
    if (media.kind === 'image_base64') {
        const contentTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
        if (
            typeof media.data !== 'string' ||
            media.data.trim().length === 0 ||
            media.data.length > PINTEREST_MAX_BASE64_LENGTH ||
            !contentTypes.includes(media.contentType)
        ) {
            return null
        }
        return {
            source_type: 'image_base64',
            content_type: media.contentType,
            data: media.data,
        }
    }
    if (media.kind === 'video_id') {
        if (typeof media.videoId !== 'string') return null
        try {
            const videoId = normalizePinterestBoardId(media.videoId)
            return { source_type: 'video_id', video_id: videoId }
        } catch {
            return null
        }
    }
    return null
}

export function normalizePinterestMediaSource(
    media: PinterestMediaSource
): Record<string, unknown> | null {
    return normalizeMediaSource(media)
}

export function createPinterestPublisher(options: PinterestPublisherOptions): PinterestPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Pinterest fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? PINTEREST_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        path: string,
        init: RequestInit,
        accessToken: string,
        context: 'read' | 'publish'
    ): Promise<
        | { readonly response: Response; readonly body: unknown }
        | { readonly failure: PinterestOperationFailure }
    > {
        try {
            const response = await fetcher(`${PINTEREST_API_BASE_URL}${path}`, {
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
            const body = await readPinterestJsonCapped(response)
            if (!response.ok) {
                return { failure: classifyResponse(response, body, accessToken, context) }
            }
            return { response, body }
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    function normalizeCredentials(
        input: VerifyPinterestConnectionInput | PublishPinterestPinInput
    ): { readonly accessToken: string; readonly boardId: string } | null {
        try {
            return {
                accessToken: normalizePinterestAccessToken(input.accessToken),
                boardId: normalizePinterestBoardId(input.boardId),
            }
        } catch {
            return null
        }
    }

    return {
        async verifyConnection(input: VerifyPinterestConnectionInput) {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return operationFailure(
                    permanentFailure(
                        'invalid_input',
                        'The Pinterest access token or board ID is invalid'
                    )
                )
            }

            const account = await request(
                '/user_account',
                { method: 'GET' },
                credentials.accessToken,
                'read'
            )
            if ('failure' in account) return operationFailure(account.failure)
            const username = isRecord(account.body) ? readNonBlank(account.body.username) : null
            if (username === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Pinterest returned an invalid account')
                )
            }

            const board = await request(
                `/boards/${encodeURIComponent(credentials.boardId)}`,
                { method: 'GET' },
                credentials.accessToken,
                'read'
            )
            if ('failure' in board) return operationFailure(board.failure)
            const boardName = isRecord(board.body) ? readNonBlank(board.body.name) : null
            if (boardName === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Pinterest returned an invalid board')
                )
            }

            return operationSuccess({
                accountId: username,
                username,
                boardId: credentials.boardId,
                boardName,
            } satisfies PinterestConnection)
        },

        async publishPin(input: PublishPinterestPinInput): Promise<PinterestPublishOutcome> {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return permanentFailure(
                    'invalid_input',
                    'The Pinterest access token or board ID is invalid'
                )
            }
            if (!isValidTitle(input.title)) {
                return permanentFailure('invalid_content', 'The Pinterest pin title is invalid')
            }
            if (!isValidBoundedText(input.description, PINTEREST_MAX_DESCRIPTION_LENGTH)) {
                return permanentFailure(
                    'invalid_content',
                    'The Pinterest pin description is invalid'
                )
            }
            if (!isValidBoundedText(input.altText, PINTEREST_MAX_ALT_TEXT_LENGTH)) {
                return permanentFailure('invalid_content', 'The Pinterest pin alt text is invalid')
            }
            let link: string | undefined
            if (input.link !== undefined) {
                try {
                    link = normalizePinterestLinkUrl(input.link)
                } catch {
                    return permanentFailure('invalid_content', 'The Pinterest pin link is invalid')
                }
            }
            const mediaSource = normalizeMediaSource(input.media)
            if (mediaSource === null) {
                return permanentFailure('invalid_content', 'The Pinterest pin media is invalid')
            }

            const result = await request(
                '/pins',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        board_id: credentials.boardId,
                        title: input.title,
                        ...(input.description === undefined
                            ? {}
                            : { description: input.description }),
                        ...(link === undefined ? {} : { link }),
                        ...(input.altText === undefined ? {} : { alt_text: input.altText }),
                        media_source: mediaSource,
                    }),
                },
                credentials.accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            const pinId = isRecord(result.body) ? readNonBlank(result.body.id) : null
            if (pinId === null) {
                if (!isRecord(result.body)) {
                    return ambiguousFailure(
                        'unexpected_response',
                        'Pinterest did not confirm the pin'
                    )
                }
                return ambiguousFailure('missing_pin_id', 'Pinterest returned no pin identifier')
            }
            return {
                type: 'published',
                externalId: pinId,
                externalUrl: `https://www.pinterest.com/pin/${pinId}/`,
            }
        },
    }
}

export function verifyPinterestConnection(
    input: VerifyPinterestConnectionInput & {
        readonly fetcher: PinterestFetcher
        readonly timeoutMs?: number
    }
): Promise<PinterestOperationResult<PinterestConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createPinterestPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishPinterestPin(
    input: PublishPinterestPinInput & {
        readonly fetcher: PinterestFetcher
        readonly timeoutMs?: number
    }
): Promise<PinterestPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createPinterestPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPin(rest)
}
