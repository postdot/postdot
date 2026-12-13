import {
    normalizeMatrixAccessToken,
    normalizeMatrixHomeserverUrl,
    normalizeMatrixRoomId,
    normalizeMatrixTransactionId,
} from './auth'
import {
    MATRIX_DEFAULT_TIMEOUT_MS,
    MATRIX_MAX_TEXT_LENGTH,
    type MatrixConnection,
    type MatrixFetcher,
    type MatrixOperationFailure,
    type MatrixOperationResult,
    type MatrixPublishOutcome,
    type MatrixPublisher,
    type MatrixPublisherOptions,
    type PublishMatrixMessageInput,
    type VerifyMatrixConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): MatrixOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: MatrixOperationFailure): MatrixOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<MatrixOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<MatrixOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<MatrixOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<MatrixOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<MatrixOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<MatrixOperationFailure, { readonly type: 'ambiguous' }> {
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

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Matrix timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: MatrixFetcher, timeoutMs: number): MatrixFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

interface MatrixErrorInfo {
    readonly errcode: string | null
    readonly retryAfterMs: number | null
}

function readMatrixError(body: unknown): MatrixErrorInfo {
    if (!isRecord(body)) return { errcode: null, retryAfterMs: null }
    const errcode = readNonBlank(body.errcode)
    const rawRetryAfterMs = body.retry_after_ms
    const retryAfterMs =
        typeof rawRetryAfterMs === 'number' &&
        Number.isSafeInteger(rawRetryAfterMs) &&
        rawRetryAfterMs >= 0
            ? rawRetryAfterMs
            : null
    return { errcode, retryAfterMs }
}

function readRetryAfterMs(response: Response, body: unknown): number | null {
    const header = response.headers.get('retry-after')
    if (header !== null) {
        const trimmed = header.trim()
        if (/^\d+$/u.test(trimmed)) {
            const seconds = Number(trimmed)
            if (Number.isSafeInteger(seconds)) return seconds * 1_000
        }
    }
    return readMatrixError(body).retryAfterMs
}

function rateLimitedFailure(response: Response, body: unknown): MatrixOperationFailure {
    const retryAfterMs = readRetryAfterMs(response, body)
    return retryableFailure(
        'rate_limited',
        retryAfterMs === null
            ? 'Matrix rate-limited the request; retry later'
            : `Matrix rate-limited the request; retry after ${retryAfterMs} milliseconds`
    )
}

const AUTHENTICATION_ERRCODES = new Set([
    'M_UNKNOWN_TOKEN',
    'M_MISSING_TOKEN',
    'M_USER_DEACTIVATED',
])
const FORBIDDEN_ERRCODES = new Set(['M_FORBIDDEN', 'M_GUEST_ACCESS_FORBIDDEN'])
const INVALID_REQUEST_ERRCODES = new Set([
    'M_TOO_LARGE',
    'M_BAD_JSON',
    'M_NOT_JSON',
    'M_INVALID_PARAM',
])

function forbiddenFailure(): MatrixOperationFailure {
    return permanentFailure(
        'forbidden',
        'Matrix denied access to this room. Check the room ID and join the room with this account first, then retry'
    )
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'publish'
): MatrixOperationFailure {
    const { errcode } = readMatrixError(body)
    if (errcode !== null && AUTHENTICATION_ERRCODES.has(errcode)) {
        return permanentFailure('authentication_required', 'Matrix rejected the access token')
    }
    if (errcode !== null && FORBIDDEN_ERRCODES.has(errcode)) {
        return forbiddenFailure()
    }
    if (errcode === 'M_NOT_FOUND') {
        return permanentFailure(
            'not_found',
            'Matrix room was not found. Check the room ID and join the room with this account first'
        )
    }
    if (errcode === 'M_LIMIT_EXCEEDED') {
        return rateLimitedFailure(response, body)
    }
    if (errcode !== null && INVALID_REQUEST_ERRCODES.has(errcode)) {
        return permanentFailure('invalid_request', 'Matrix rejected the request')
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? ambiguousFailure(
                  'unexpected_response',
                  'Matrix redirected the request; check the homeserver URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Matrix redirected the request; check the homeserver URL'
              )
    }
    if (status === 401) {
        return permanentFailure('authentication_required', 'Matrix rejected the access token')
    }
    if (status === 403) {
        return forbiddenFailure()
    }
    if (status === 404) {
        return permanentFailure(
            'not_found',
            'Matrix room was not found. Check the room ID and join the room with this account first'
        )
    }
    if (status === 429) {
        return rateLimitedFailure(response, body)
    }
    if (status === 400 || status === 413 || status === 422) {
        return permanentFailure('invalid_request', 'Matrix rejected the request')
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Matrix did not confirm the message outcome')
            : retryableFailure('provider_failure', 'Matrix could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Matrix did not confirm the message outcome')
        : retryableFailure('provider_failure', 'Matrix returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): MatrixOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort
                ? 'The Matrix message request timed out'
                : 'The Matrix message outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Matrix connection request timed out'
            : 'Matrix could not verify the connection'
    )
}

export function createMatrixPublisher(options: MatrixPublisherOptions): MatrixPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Matrix fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? MATRIX_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        homeserverUrl: string,
        path: string,
        init: RequestInit,
        accessToken: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: MatrixOperationFailure }> {
        try {
            const response = await fetcher(`${homeserverUrl}${path}`, {
                ...init,
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    'content-type': 'application/json; charset=utf-8',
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

    function roomStatePath(roomId: string, eventType: string): string {
        return `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/${eventType}`
    }

    return {
        async verifyConnection(input: VerifyMatrixConnectionInput) {
            let homeserverUrl: string
            try {
                homeserverUrl = normalizeMatrixHomeserverUrl(input.homeserverUrl)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Matrix homeserver URL is invalid')
                )
            }
            let roomId: string
            try {
                roomId = normalizeMatrixRoomId(input.roomId)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Matrix room ID is invalid')
                )
            }
            let accessToken: string
            try {
                accessToken = normalizeMatrixAccessToken(input.accessToken)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Matrix access token is invalid')
                )
            }

            const whoami = await request(
                homeserverUrl,
                '/_matrix/client/v3/account/whoami',
                { method: 'GET' },
                accessToken,
                'read'
            )
            if ('failure' in whoami) return operationFailure(whoami.failure)
            const userId = isRecord(whoami.body) ? readNonBlank(whoami.body.user_id) : null
            if (userId === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Matrix returned an invalid account')
                )
            }

            const member = await request(
                homeserverUrl,
                `${roomStatePath(roomId, 'm.room.member')}/${encodeURIComponent(userId)}`,
                { method: 'GET' },
                accessToken,
                'read'
            )
            if ('failure' in member) {
                // A missing membership event or room reads as "not joined here".
                if (
                    member.failure.type === 'permanent_failure' &&
                    member.failure.code === 'not_found'
                ) {
                    return operationFailure(forbiddenFailure())
                }
                return operationFailure(member.failure)
            }
            const membership = isRecord(member.body) ? readNonBlank(member.body.membership) : null
            if (membership !== 'join') {
                return operationFailure(forbiddenFailure())
            }

            const encryption = await request(
                homeserverUrl,
                roomStatePath(roomId, 'm.room.encryption'),
                { method: 'GET' },
                accessToken,
                'read'
            )
            if ('failure' in encryption) {
                const unencrypted =
                    encryption.failure.type === 'permanent_failure' &&
                    encryption.failure.code === 'not_found'
                if (!unencrypted) return operationFailure(encryption.failure)
            } else if (
                isRecord(encryption.body) &&
                readNonBlank(encryption.body.algorithm) !== null
            ) {
                return operationFailure(
                    permanentFailure(
                        'invalid_request',
                        'This Matrix room is end-to-end encrypted. Postdot publishes plaintext messages and cannot post to encrypted rooms'
                    )
                )
            }

            let roomName: string | null = null
            const nameResult = await request(
                homeserverUrl,
                roomStatePath(roomId, 'm.room.name'),
                { method: 'GET' },
                accessToken,
                'read'
            )
            if (!('failure' in nameResult) && isRecord(nameResult.body)) {
                roomName = readNonBlank(nameResult.body.name)
            }

            return operationSuccess({
                accountId: userId,
                username: userId,
                homeserverUrl,
                roomId,
                roomName,
            } satisfies MatrixConnection)
        },

        async publishMessage(input: PublishMatrixMessageInput): Promise<MatrixPublishOutcome> {
            let homeserverUrl: string
            try {
                homeserverUrl = normalizeMatrixHomeserverUrl(input.homeserverUrl)
            } catch {
                return permanentFailure('invalid_input', 'The Matrix homeserver URL is invalid')
            }
            let roomId: string
            try {
                roomId = normalizeMatrixRoomId(input.roomId)
            } catch {
                return permanentFailure('invalid_input', 'The Matrix room ID is invalid')
            }
            let accessToken: string
            try {
                accessToken = normalizeMatrixAccessToken(input.accessToken)
            } catch {
                return permanentFailure('invalid_input', 'The Matrix access token is invalid')
            }
            if (
                typeof input.text !== 'string' ||
                input.text.trim().length === 0 ||
                input.text.length > MATRIX_MAX_TEXT_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Matrix message text is invalid')
            }
            let transactionId: string
            try {
                transactionId =
                    input.transactionId === undefined
                        ? crypto.randomUUID()
                        : normalizeMatrixTransactionId(input.transactionId)
            } catch {
                return permanentFailure('invalid_input', 'The Matrix transaction ID is invalid')
            }

            const result = await request(
                homeserverUrl,
                `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${encodeURIComponent(transactionId)}`,
                {
                    method: 'PUT',
                    body: JSON.stringify({ msgtype: 'm.text', body: input.text }),
                },
                accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            const eventId = isRecord(result.body) ? readNonBlank(result.body.event_id) : null
            if (eventId === null) {
                return ambiguousFailure('missing_event_id', 'Matrix returned no event identifier')
            }
            return { type: 'published', externalId: eventId }
        },
    }
}

export function verifyMatrixConnection(
    input: VerifyMatrixConnectionInput & {
        readonly fetcher: MatrixFetcher
        readonly timeoutMs?: number
    }
): Promise<MatrixOperationResult<MatrixConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMatrixPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishMatrixMessage(
    input: PublishMatrixMessageInput & {
        readonly fetcher: MatrixFetcher
        readonly timeoutMs?: number
    }
): Promise<MatrixPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMatrixPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishMessage(rest)
}
