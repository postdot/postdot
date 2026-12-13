import { normalizeMicropubAccessToken, normalizeMicropubEndpointUrl } from './auth'
import {
    MICROPUB_DEFAULT_TIMEOUT_MS,
    MICROPUB_MAX_BODY_LENGTH,
    MICROPUB_MAX_TITLE_LENGTH,
    type MicropubConnection,
    type MicropubFetcher,
    type MicropubOperationFailure,
    type MicropubOperationResult,
    type MicropubPublisher,
    type MicropubPublisherOptions,
    type MicropubPublishOutcome,
    type PublishMicropubPostInput,
    type VerifyMicropubConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): MicropubOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: MicropubOperationFailure): MicropubOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<MicropubOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<MicropubOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<MicropubOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<MicropubOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<MicropubOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<MicropubOperationFailure, { readonly type: 'ambiguous' }> {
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
        throw new TypeError('Micropub timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: MicropubFetcher, timeoutMs: number): MicropubFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

const MAX_ERROR_SUMMARY_LENGTH = 200

function sanitizeSummary(value: unknown, accessToken?: string): string | null {
    if (typeof value !== 'string') return null
    let withoutControls = ''
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        withoutControls += code < 0x20 || code === 0x7f ? ' ' : character
    }
    // A buggy endpoint must never echo the credential back in an error.
    const redacted =
        accessToken === undefined || accessToken.length === 0
            ? withoutControls
            : withoutControls.split(accessToken).join('[redacted]')
    const cleaned = redacted.replace(/\s+/gu, ' ').trim()
    return cleaned.length > 0 ? cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH) : null
}

function readMicropubError(
    body: unknown,
    accessToken?: string
): { error: string | null; description: string | null } {
    if (!isRecord(body)) return { error: null, description: null }
    return {
        error: readNonBlank(body.error),
        description: sanitizeSummary(body.error_description, accessToken),
    }
}

function readRetryAfterMs(response: Response): number | null {
    const header = response.headers.get('retry-after')
    if (header === null) return null
    const trimmed = header.trim()
    if (!/^\d+(?:\.\d+)?$/u.test(trimmed)) return null
    const seconds = Number(trimmed)
    return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) * 1_000 : null
}

function rateLimitedFailure(response: Response): MicropubOperationFailure {
    const retryAfterMs = readRetryAfterMs(response)
    return retryableFailure(
        'rate_limited',
        retryAfterMs === null
            ? 'Micropub rate-limited the request; retry later'
            : `Micropub rate-limited the request; retry after ${retryAfterMs} milliseconds`
    )
}

const AUTHENTICATION_ERRORS = new Set(['unauthorized', 'invalid_token'])
const FORBIDDEN_ERRORS = new Set(['forbidden', 'insufficient_scope'])

function invalidRequestFailure(body: unknown, accessToken?: string): MicropubOperationFailure {
    const { description } = readMicropubError(body, accessToken)
    return permanentFailure(
        'invalid_request',
        description === null
            ? 'Micropub rejected the request'
            : `Micropub rejected the request: ${description}`
    )
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'publish',
    accessToken?: string
): MicropubOperationFailure {
    const { error } = readMicropubError(body, accessToken)
    if (error !== null && AUTHENTICATION_ERRORS.has(error)) {
        return permanentFailure('authentication_required', 'Micropub rejected the access token')
    }
    if (error !== null && FORBIDDEN_ERRORS.has(error)) {
        return permanentFailure('forbidden', 'Micropub denied permission for this request')
    }
    if (error === 'invalid_request') {
        return invalidRequestFailure(body, accessToken)
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Micropub did not confirm the post outcome')
            : retryableFailure(
                  'provider_failure',
                  'Micropub redirected the request; check the endpoint URL'
              )
    }
    if (status === 401) {
        return permanentFailure('authentication_required', 'Micropub rejected the access token')
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'Micropub denied permission for this request')
    }
    if (status === 404) {
        return permanentFailure('not_found', 'Micropub could not find the requested resource')
    }
    if (status === 429) {
        return rateLimitedFailure(response)
    }
    if (status === 400 || status === 422) {
        return invalidRequestFailure(body, accessToken)
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Micropub did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Micropub could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Micropub did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Micropub returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): MicropubOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Micropub post request timed out' : 'The Micropub post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Micropub connection request timed out'
            : 'Micropub could not verify the connection'
    )
}

function hasControlCharacter(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

function resolvePostUrl(value: unknown, endpointUrl: string): string | null {
    const raw = readNonBlank(value)
    if (raw === null || /\s/u.test(raw) || hasControlCharacter(raw)) return null
    try {
        const url = new URL(raw, endpointUrl)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username.length > 0 || url.password.length > 0) return null
        return url.href
    } catch {
        return null
    }
}

export function createMicropubPublisher(options: MicropubPublisherOptions): MicropubPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Micropub fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? MICROPUB_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        endpointUrl: string,
        path: string,
        init: RequestInit,
        accessToken: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: MicropubOperationFailure }> {
        try {
            const response = await fetcher(`${endpointUrl}${path}`, {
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
            const parsed = await readJsonResponse(response)
            if (!response.ok)
                return { failure: classifyResponse(response, parsed.body, context, accessToken) }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    function normalizeCredentials(
        input: VerifyMicropubConnectionInput | PublishMicropubPostInput
    ): { readonly endpointUrl: string; readonly accessToken: string } | null {
        try {
            return {
                endpointUrl: normalizeMicropubEndpointUrl(input.endpointUrl),
                accessToken: normalizeMicropubAccessToken(input.accessToken),
            }
        } catch {
            return null
        }
    }

    return {
        async verifyConnection(input: VerifyMicropubConnectionInput) {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return operationFailure(
                    permanentFailure(
                        'invalid_input',
                        'The Micropub endpoint URL or access token is invalid'
                    )
                )
            }

            const config = await request(
                credentials.endpointUrl,
                '?q=config',
                { method: 'GET' },
                credentials.accessToken,
                'read'
            )
            if ('failure' in config) return operationFailure(config.failure)
            // `q=config` is a SHOULD per W3C Micropub §3.7.1: any 2xx means
            // the endpoint accepted the token, even with an empty or
            // non-JSON body from a minimal server.

            return operationSuccess({
                accountId: credentials.endpointUrl,
                endpointUrl: credentials.endpointUrl,
            } satisfies MicropubConnection)
        },

        async publishPost(input: PublishMicropubPostInput): Promise<MicropubPublishOutcome> {
            const credentials = normalizeCredentials(input)
            if (credentials === null) {
                return permanentFailure(
                    'invalid_input',
                    'The Micropub endpoint URL or access token is invalid'
                )
            }
            const title = input.title === undefined || input.title === null ? null : input.title
            if (
                title !== null &&
                (typeof title !== 'string' || title.length > MICROPUB_MAX_TITLE_LENGTH)
            ) {
                return permanentFailure('invalid_input', 'The Micropub post title is invalid')
            }
            if (
                typeof input.bodyText !== 'string' ||
                input.bodyText.trim().length === 0 ||
                input.bodyText.length > MICROPUB_MAX_BODY_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Micropub post body is invalid')
            }

            const form = new URLSearchParams()
            form.set('h', 'entry')
            if (title !== null && title.trim().length > 0) form.set('name', title)
            form.set('content', input.bodyText)

            const result = await request(
                credentials.endpointUrl,
                '',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
                    body: form.toString(),
                },
                credentials.accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure

            const status = result.response.status
            if (status !== 201 && status !== 202) {
                return ambiguousFailure(
                    'unexpected_response',
                    'Micropub did not confirm the post outcome'
                )
            }
            const locationUrl = resolvePostUrl(
                result.response.headers.get('location'),
                credentials.endpointUrl
            )
            if (locationUrl !== null) {
                return { type: 'published', externalId: locationUrl, externalUrl: locationUrl }
            }
            if (isRecord(result.body)) {
                const bodyUrl = resolvePostUrl(result.body.url, credentials.endpointUrl)
                if (bodyUrl !== null) {
                    return { type: 'published', externalId: bodyUrl, externalUrl: bodyUrl }
                }
            }
            return ambiguousFailure(
                'missing_location',
                'Micropub accepted the post but returned no post URL'
            )
        },
    }
}

export function verifyMicropubConnection(
    input: VerifyMicropubConnectionInput & {
        readonly fetcher: MicropubFetcher
        readonly timeoutMs?: number
    }
): Promise<MicropubOperationResult<MicropubConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMicropubPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishMicropubPost(
    input: PublishMicropubPostInput & {
        readonly fetcher: MicropubFetcher
        readonly timeoutMs?: number
    }
): Promise<MicropubPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMicropubPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPost(rest)
}
