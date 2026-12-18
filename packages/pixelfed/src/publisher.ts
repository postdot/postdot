import { normalizePixelfedAccessToken, normalizePixelfedInstanceUrl } from './auth'
import {
    PIXELFED_DEFAULT_TIMEOUT_MS,
    PIXELFED_MAX_ALT_TEXT_LENGTH,
    PIXELFED_MAX_IMAGE_BYTES,
    PIXELFED_MAX_MEDIA_ITEMS,
    PIXELFED_MAX_SPOILER_TEXT_LENGTH,
    PIXELFED_MAX_TEXT_LENGTH,
    PIXELFED_MEDIA_UPLOAD_TIMEOUT_MS,
    PIXELFED_MAX_VIDEO_BYTES,
    pixelfedMediaMimeTypes,
    pixelfedVisibilities,
    type PixelfedAccount,
    type PixelfedFetcher,
    type PixelfedMediaUploadOutcome,
    type PixelfedOperationFailure,
    type PixelfedOperationResult,
    type PixelfedPublisher,
    type PixelfedPublisherOptions,
    type PixelfedPublishOutcome,
    type PixelfedMediaUploadInput,
    type PublishPixelfedStatusInput,
    type VerifyPixelfedConnectionInput,
} from './contract'
import { createPixelfedMediaMultipart } from './multipart'

type PixelfedContext = 'read' | 'media' | 'status'

function operationSuccess<Value>(value: Value): PixelfedOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: PixelfedOperationFailure): PixelfedOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<PixelfedOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<PixelfedOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<PixelfedOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<PixelfedOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<PixelfedOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<PixelfedOperationFailure, { readonly type: 'ambiguous' }> {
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

/** Pixelfed returns media and status identifiers as a string or a number. */
function readIdentifier(value: unknown): string | null {
    if (typeof value === 'number') {
        return Number.isSafeInteger(value) ? String(value) : null
    }
    return readNonBlank(value)
}

/** Pixelfed reports `error` for a failed request and `message` for a bare one. */
function readErrorMessage(body: unknown): string | null {
    if (!isRecord(body)) return null
    return readNonBlank(body.error) ?? readNonBlank(body.message)
}

function redactSecrets(value: string, secrets: readonly string[]): string {
    return secrets.reduce(
        (redacted, secret) =>
            secret.length === 0
                ? redacted
                : redacted
                      .replaceAll(secret, '[redacted]')
                      .replaceAll(encodeURIComponent(secret), '[redacted]'),
        value
    )
}

function responseMessage(body: unknown, fallback: string, secrets: readonly string[]): string {
    const message = readErrorMessage(body)
    return message === null ? fallback : redactSecrets(message, secrets).slice(0, 500)
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Pixelfed timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: PixelfedFetcher, timeoutMs: number): PixelfedFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: PixelfedContext,
    secrets: readonly string[]
): PixelfedOperationFailure {
    const status = response.status
    if (status === 401) {
        return permanentFailure('unauthorized', 'Pixelfed rejected the access token')
    }
    if (status === 403) {
        return permanentFailure(
            'forbidden',
            responseMessage(body, 'Pixelfed denied permission for this request', secrets)
        )
    }
    if (status === 429) {
        return retryableFailure('rate_limited', 'Pixelfed rate-limited the request')
    }
    if (status >= 300 && status < 400) {
        return context === 'read'
            ? retryableFailure(
                  'provider_failure',
                  'Pixelfed redirected the request; check the installation URL'
              )
            : permanentFailure(
                  'invalid_input',
                  'Pixelfed redirected the request; check the installation URL'
              )
    }
    if (status === 404) {
        if (context === 'read') {
            return permanentFailure(
                'installation_not_found',
                'The Pixelfed API is unreachable at that installation URL'
            )
        }
        return permanentFailure(
            'invalid_content',
            responseMessage(body, 'Pixelfed could not find the post or its uploaded media', secrets)
        )
    }
    if (status === 413) {
        const message =
            context === 'read'
                ? 'Pixelfed rejected the request as too large'
                : 'The media exceeds the size your Pixelfed installation accepts'
        return permanentFailure(context === 'read' ? 'invalid_input' : 'invalid_content', message)
    }
    if (status === 400 || status === 422) {
        if (context === 'read') {
            return permanentFailure(
                'invalid_input',
                responseMessage(body, 'Pixelfed rejected the request', secrets)
            )
        }
        return permanentFailure(
            'invalid_content',
            responseMessage(
                body,
                context === 'media'
                    ? 'Pixelfed rejected the media upload'
                    : 'Pixelfed rejected the post',
                secrets
            )
        )
    }
    if (status >= 500) {
        if (context === 'read') {
            return retryableFailure('provider_failure', 'Pixelfed could not verify the account')
        }
        return ambiguousFailure(
            'provider_failure',
            context === 'media'
                ? 'Pixelfed did not confirm the media upload outcome'
                : 'Pixelfed did not confirm the post outcome'
        )
    }
    if (status >= 400) {
        if (context === 'read') {
            return permanentFailure(
                'invalid_input',
                responseMessage(body, 'Pixelfed rejected the request', secrets)
            )
        }
        return permanentFailure(
            'invalid_content',
            responseMessage(
                body,
                context === 'media'
                    ? 'Pixelfed rejected the media upload'
                    : 'Pixelfed rejected the post',
                secrets
            )
        )
    }
    return context === 'read'
        ? retryableFailure('provider_failure', 'Pixelfed returned an unexpected response')
        : ambiguousFailure(
              'unexpected_response',
              context === 'media'
                  ? 'Pixelfed did not confirm the media upload outcome'
                  : 'Pixelfed did not confirm the post outcome'
          )
}

function classifyException(error: unknown, context: PixelfedContext): PixelfedOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'read') {
        return retryableFailure(
            'provider_failure',
            isAbort
                ? 'The Pixelfed account request timed out'
                : 'Pixelfed could not verify the account'
        )
    }
    return ambiguousFailure(
        isAbort ? 'provider_timeout' : 'network_failure',
        context === 'media'
            ? isAbort
                ? 'The Pixelfed media upload timed out'
                : 'The Pixelfed media upload outcome is unknown'
            : isAbort
              ? 'The Pixelfed post request timed out'
              : 'The Pixelfed post outcome is unknown'
    )
}

function readPixelfedAccount(value: unknown, instanceUrl: string): PixelfedAccount | null {
    if (!isRecord(value)) return null
    const id = readIdentifier(value.id)
    const username = readNonBlank(value.username)
    if (id === null || username === null) return null
    const acct = readNonBlank(value.acct) ?? username
    const displayName = readNonBlank(value.display_name) ?? acct
    return {
        accountId: id,
        handle: acct,
        displayName,
        instanceUrl,
    }
}

function readMediaAttachment(value: unknown): { id: string; url: string } | null {
    if (!isRecord(value)) return null
    const id = readIdentifier(value.id)
    const url = readNonBlank(value.url)
    if (id === null || url === null) return null
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return null
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (parsed.username.length > 0 || parsed.password.length > 0) return null
    return { id, url }
}

function isVideoContentType(contentType: string): boolean {
    return contentType.startsWith('video/')
}

export function createPixelfedPublisher(options: PixelfedPublisherOptions): PixelfedPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Pixelfed fetcher is required')
    }
    const readFetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? PIXELFED_DEFAULT_TIMEOUT_MS)
    )
    const uploadFetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.mediaUploadTimeoutMs ?? PIXELFED_MEDIA_UPLOAD_TIMEOUT_MS)
    )

    async function request(
        transport: PixelfedFetcher,
        url: string,
        accessToken: string,
        init: RequestInit,
        context: PixelfedContext
    ): Promise<JsonResponse | { readonly failure: PixelfedOperationFailure }> {
        try {
            const response = await transport(url, {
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
            if (!response.ok) {
                return { failure: classifyResponse(response, parsed.body, context, [accessToken]) }
            }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    return {
        async verifyAccount(input: VerifyPixelfedConnectionInput) {
            let instanceUrl: string
            try {
                instanceUrl = normalizePixelfedInstanceUrl(input.instanceUrl)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Pixelfed installation URL is invalid')
                )
            }
            let accessToken: string
            try {
                accessToken = normalizePixelfedAccessToken(input.accessToken)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Pixelfed access token is invalid')
                )
            }

            const result = await request(
                readFetcher,
                `${instanceUrl}/api/v1/accounts/verify_credentials`,
                accessToken,
                { method: 'GET' },
                'read'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const account = readPixelfedAccount(result.body, instanceUrl)
            if (account === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Pixelfed returned an invalid account')
                )
            }
            return operationSuccess(account)
        },

        async uploadMedia(input: PixelfedMediaUploadInput): Promise<PixelfedMediaUploadOutcome> {
            let accessToken: string
            try {
                accessToken = normalizePixelfedAccessToken(input.accessToken)
            } catch {
                return permanentFailure('invalid_input', 'The Pixelfed access token is invalid')
            }
            let origin: string
            try {
                origin = normalizePixelfedInstanceUrl(input.instanceUrl)
            } catch {
                return permanentFailure('invalid_input', 'The Pixelfed installation URL is invalid')
            }

            const isVideo = isVideoContentType(input.contentType)
            if (!(pixelfedMediaMimeTypes as readonly string[]).includes(input.contentType)) {
                return permanentFailure(
                    'invalid_input',
                    'The Pixelfed media content type is not supported'
                )
            }
            const maxBytes = isVideo ? PIXELFED_MAX_VIDEO_BYTES : PIXELFED_MAX_IMAGE_BYTES
            if (!Number.isSafeInteger(input.size) || input.size <= 0 || input.size > maxBytes) {
                return permanentFailure(
                    'invalid_input',
                    isVideo
                        ? 'The Pixelfed video exceeds the portable video limit'
                        : 'The Pixelfed image exceeds the portable image limit'
                )
            }
            const accessibilityText = input.accessibilityText.trim()
            if (
                accessibilityText.length > PIXELFED_MAX_ALT_TEXT_LENGTH ||
                /\p{Cc}/u.test(accessibilityText)
            ) {
                return permanentFailure('invalid_input', 'The Pixelfed alternative text is invalid')
            }
            if (input.filename.trim().length === 0) {
                return permanentFailure('invalid_input', 'The Pixelfed media file name is invalid')
            }

            let multipart: ReturnType<typeof createPixelfedMediaMultipart>
            try {
                multipart = createPixelfedMediaMultipart({
                    contentType: input.contentType,
                    filename: input.filename.trim(),
                    accessibilityText,
                    size: input.size,
                    stream: input.stream,
                })
            } catch {
                return permanentFailure(
                    'invalid_input',
                    'The Pixelfed media content type is invalid'
                )
            }

            const result = await request(
                uploadFetcher,
                `${origin}/api/v1/media`,
                accessToken,
                {
                    method: 'POST',
                    headers: {
                        'content-type': multipart.contentType,
                        'content-length': String(multipart.size),
                    },
                    body: multipart.stream,
                },
                'media'
            )
            await multipart.stream.cancel().catch(() => undefined)
            if ('failure' in result) return result.failure

            const attachment = readMediaAttachment(result.body)
            if (attachment === null) {
                return ambiguousFailure(
                    'missing_media_id',
                    'Pixelfed returned no media identifier or URL'
                )
            }
            return {
                type: 'uploaded',
                remoteMediaId: attachment.id,
                remoteMediaUrl: attachment.url,
            }
        },

        async publishStatus(input: PublishPixelfedStatusInput): Promise<PixelfedPublishOutcome> {
            let instanceUrl: string
            try {
                instanceUrl = normalizePixelfedInstanceUrl(input.instanceUrl)
            } catch {
                return permanentFailure('invalid_input', 'The Pixelfed installation URL is invalid')
            }
            let accessToken: string
            try {
                accessToken = normalizePixelfedAccessToken(input.accessToken)
            } catch {
                return permanentFailure('invalid_input', 'The Pixelfed access token is invalid')
            }
            if (
                typeof input.text !== 'string' ||
                input.text.trim().length === 0 ||
                input.text.length > PIXELFED_MAX_TEXT_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Pixelfed caption is invalid')
            }
            if (
                !Array.isArray(input.mediaIds) ||
                input.mediaIds.length === 0 ||
                input.mediaIds.length > PIXELFED_MAX_MEDIA_ITEMS
            ) {
                return permanentFailure(
                    'invalid_input',
                    'A Pixelfed post requires one to ten uploaded media items'
                )
            }
            for (const mediaId of input.mediaIds) {
                if (
                    typeof mediaId !== 'string' ||
                    mediaId.trim().length === 0 ||
                    /\s/u.test(mediaId)
                ) {
                    return permanentFailure(
                        'invalid_input',
                        'The Pixelfed media identifier is invalid'
                    )
                }
            }
            const visibility = input.visibility ?? 'public'
            if (!(pixelfedVisibilities as readonly string[]).includes(visibility)) {
                return permanentFailure('invalid_input', 'The Pixelfed post visibility is invalid')
            }
            if (input.sensitive !== undefined && typeof input.sensitive !== 'boolean') {
                return permanentFailure('invalid_input', 'The Pixelfed sensitive option is invalid')
            }
            let spoilerText: string | undefined
            if (input.spoilerText !== undefined) {
                const trimmed = input.spoilerText.trim()
                if (trimmed.length === 0 || trimmed.length > PIXELFED_MAX_SPOILER_TEXT_LENGTH) {
                    return permanentFailure(
                        'invalid_input',
                        'The Pixelfed content warning is invalid'
                    )
                }
                spoilerText = trimmed
            }

            const body = new URLSearchParams()
            body.append('status', input.text)
            for (const mediaId of input.mediaIds) body.append('media_ids[]', mediaId)
            body.append('visibility', visibility)
            if (input.sensitive !== undefined) {
                body.append('sensitive', input.sensitive ? 'true' : 'false')
            }
            if (spoilerText !== undefined) body.append('spoiler_text', spoilerText)

            const result = await request(
                readFetcher,
                `${instanceUrl}/api/v1/statuses`,
                accessToken,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body,
                },
                'status'
            )
            if ('failure' in result) return result.failure
            if (!isRecord(result.body)) {
                return ambiguousFailure('missing_status_id', 'Pixelfed returned no post identifier')
            }
            const statusId = readIdentifier(result.body.id)
            if (statusId === null) {
                return ambiguousFailure('missing_status_id', 'Pixelfed returned no post identifier')
            }
            const statusUrl = readNonBlank(result.body.url)
            const externalUrl =
                statusUrl !== null && isSameOriginUrl(statusUrl, instanceUrl)
                    ? statusUrl
                    : `${instanceUrl}/p/${encodeURIComponent(statusId)}`
            return {
                type: 'published',
                externalId: statusId,
                externalUrl,
            }
        },
    }
}

function isSameOriginUrl(value: string, origin: string): boolean {
    try {
        const url = new URL(value)
        return url.origin === origin && url.username.length === 0 && url.password.length === 0
    } catch {
        return false
    }
}

export function verifyPixelfedConnection(
    input: VerifyPixelfedConnectionInput & {
        readonly fetcher: PixelfedFetcher
        readonly timeoutMs?: number
    }
): Promise<PixelfedOperationResult<PixelfedAccount>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createPixelfedPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyAccount(rest)
}
