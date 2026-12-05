import type {
    MastodonAccount,
    MastodonApplication,
    MastodonFetcher,
    MastodonMediaAttachment,
    MastodonMediaUploadOutcome,
    MastodonOperationFailure,
    MastodonOperationResult,
    MastodonPublishOutcome,
    MastodonPublisher,
    MastodonPublisherOptions,
} from './contract'
import { MASTODON_DEFAULT_TIMEOUT_MS, MASTODON_MAX_VIDEO_BYTES } from './contract'
import { mastodonPollError } from './poll'
import { createVideoMultipart } from './video-multipart'

const mastodonBasePath = '/api'

export function normalizeMastodonInstanceOrigin(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value) {
        throw new Error('Mastodon instance URL must not contain outer spaces')
    }
    const url = new URL(exact)
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.pathname !== '/' ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new Error('Mastodon instance URL must be an HTTPS origin')
    }
    return url.origin
}

function endpoint(baseUrl: string, path: string): string {
    return `${baseUrl}${mastodonBasePath}${path}`
}

function operationSuccess<Value>(value: Value): MastodonOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: MastodonOperationFailure): MastodonOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<MastodonOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<MastodonOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<MastodonOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<MastodonOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<MastodonOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string,
    remoteMediaId?: string
): Extract<MastodonOperationFailure, { readonly type: 'ambiguous' }> {
    return {
        type: 'ambiguous',
        code,
        errorMessage,
        ...(remoteMediaId === undefined ? {} : { remoteMediaId }),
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

function responseMessage(body: unknown, fallback: string, secrets: readonly string[]): string {
    if (body !== null && typeof body === 'object' && 'error' in body) {
        const error = body.error
        if (typeof error === 'string' && error.trim().length > 0) {
            return redactSecrets(error.trim(), secrets).slice(0, 500)
        }
    }
    return fallback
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

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readApplication(value: unknown): MastodonApplication | null {
    if (!isRecord(value)) return null
    const clientId = readString(value.client_id)
    const clientSecret = readString(value.client_secret)
    return clientId === null || clientSecret === null ? null : { clientId, clientSecret }
}

function readAccount(value: unknown): MastodonAccount | null {
    if (!isRecord(value)) return null
    const id = readString(value.id)
    const acct = readString(value.acct)
    const username = readString(value.username)
    const displayName = value.display_name
    if (
        id === null ||
        acct === null ||
        username === null ||
        (displayName !== null && typeof displayName !== 'string')
    ) {
        return null
    }
    return { id, acct, username, displayName: displayName === null ? null : displayName }
}

function readMediaAttachment(value: unknown): MastodonMediaAttachment | null {
    if (!isRecord(value)) return null
    const id = readString(value.id)
    const type = readString(value.type)
    const url = value.url
    if (id === null || type === null || (url !== null && typeof url !== 'string')) return null
    return { id, type, url: url === null ? null : url }
}

function buildHeaders(accessToken?: string, extra?: RequestInit['headers']): Headers {
    const headers = new Headers(extra)
    headers.set('accept', 'application/json')
    if (accessToken !== undefined) headers.set('authorization', `Bearer ${accessToken}`)
    return headers
}

function withTimeout(fetcher: MastodonFetcher, timeoutMs: number): MastodonFetcher {
    return async (input, init) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            return await fetcher(input, {
                ...init,
                signal: init?.signal
                    ? AbortSignal.any([init.signal, controller.signal])
                    : controller.signal,
            })
        } finally {
            clearTimeout(timer)
        }
    }
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'application' | 'media' | 'status',
    secrets: readonly string[],
    remoteMediaId?: string
): MastodonOperationFailure {
    const message = responseMessage(body, `Mastodon returned HTTP ${response.status}`, secrets)
    if (response.status === 401) return permanentFailure('authentication_required', message)
    if (response.status === 403) return permanentFailure('forbidden', message)
    if (response.status === 409) return retryableFailure('conflict', message)
    if (response.status === 429) return retryableFailure('rate_limited', message)
    if (response.status === 400 || response.status === 404 || response.status === 422) {
        return permanentFailure('invalid_request', message)
    }
    if (response.status >= 500) {
        return context === 'status' || context === 'media'
            ? ambiguousFailure('provider_failure', message, remoteMediaId)
            : retryableFailure('provider_failure', message)
    }
    return context === 'status' || context === 'media'
        ? ambiguousFailure('unexpected_response', message, remoteMediaId)
        : retryableFailure('provider_failure', message)
}

function classifyException(
    error: unknown,
    context: 'read' | 'application' | 'media' | 'status',
    remoteMediaId?: string
): MastodonOperationFailure {
    if (hasErrorCode(error, 'network_policy_denied')) {
        return permanentFailure(
            'network_policy_denied',
            'The Mastodon instance is blocked by the server network policy'
        )
    }
    const isAbort = error instanceof DOMException && error.name === 'AbortError'
    const message = isAbort
        ? 'The Mastodon request timed out'
        : 'The Mastodon request could not be completed'
    return context === 'status' || context === 'media'
        ? ambiguousFailure(isAbort ? 'provider_timeout' : 'network_failure', message, remoteMediaId)
        : retryableFailure('provider_failure', message)
}

function hasErrorCode(error: unknown, code: string): boolean {
    return isRecord(error) && error.code === code
}

export function createMastodonPublisher(options: MastodonPublisherOptions): MastodonPublisher {
    const baseUrl = normalizeMastodonInstanceOrigin(options.baseUrl)
    const fetcher = withTimeout(
        options.fetcher ?? fetch,
        options.timeoutMs ?? MASTODON_DEFAULT_TIMEOUT_MS
    )

    async function request(
        path: string,
        init: RequestInit,
        accessToken: string | undefined,
        context: 'read' | 'application' | 'media' | 'status',
        remoteMediaId?: string
    ): Promise<JsonResponse | { readonly failure: MastodonOperationFailure }> {
        try {
            const response = await fetcher(endpoint(baseUrl, path), {
                ...init,
                headers: buildHeaders(accessToken, init.headers),
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok)
                return {
                    failure: classifyResponse(
                        response,
                        parsed.body,
                        context,
                        accessToken === undefined ? [] : [accessToken],
                        remoteMediaId
                    ),
                }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context, remoteMediaId) }
        }
    }

    return {
        async getPollLimits() {
            const result = await request('/v2/instance', { method: 'GET' }, undefined, 'read')
            if ('failure' in result) return operationFailure(result.failure)
            const configuration = isRecord(result.body) ? result.body.configuration : null
            const limits = isRecord(configuration) ? configuration.polls : null
            if (
                !isRecord(limits) ||
                ![
                    'max_options',
                    'max_characters_per_option',
                    'min_expiration',
                    'max_expiration',
                ].every(
                    key =>
                        typeof limits[key] === 'number' &&
                        Number.isSafeInteger(limits[key]) &&
                        limits[key] > 0
                ) ||
                (limits.max_options as number) < 2 ||
                (limits.max_expiration as number) < (limits.min_expiration as number)
            )
                return operationFailure(
                    permanentFailure(
                        'invalid_request',
                        'The Mastodon instance does not advertise usable poll limits'
                    )
                )
            return operationSuccess({
                maxOptions: limits.max_options as number,
                maxCharactersPerOption: limits.max_characters_per_option as number,
                minExpiration: limits.min_expiration as number,
                maxExpiration: limits.max_expiration as number,
            })
        },
        async getVideoLimits() {
            const result = await request('/v2/instance', { method: 'GET' }, undefined, 'read')
            if ('failure' in result) return operationFailure(result.failure)
            const configuration = isRecord(result.body) ? result.body.configuration : null
            const limits = isRecord(configuration) ? configuration.media_attachments : null
            if (
                !isRecord(limits) ||
                !Array.isArray(limits.supported_mime_types) ||
                !limits.supported_mime_types.every(item => typeof item === 'string') ||
                typeof limits.video_size_limit !== 'number' ||
                !Number.isSafeInteger(limits.video_size_limit) ||
                limits.video_size_limit <= 0 ||
                typeof limits.video_matrix_limit !== 'number' ||
                !Number.isSafeInteger(limits.video_matrix_limit) ||
                limits.video_matrix_limit <= 0
            )
                return operationFailure(
                    permanentFailure(
                        'invalid_request',
                        'The Mastodon instance does not advertise usable video limits'
                    )
                )
            return operationSuccess({
                supportedMimeTypes: limits.supported_mime_types,
                maxBytes: limits.video_size_limit,
                maxPixels: limits.video_matrix_limit,
            })
        },

        async registerApplication(input) {
            const body = new URLSearchParams({
                client_name: input.clientName,
                redirect_uris: input.redirectUri,
                scopes: input.scopes.join(' '),
                ...(input.website === undefined ? {} : { website: input.website }),
            })
            const result = await request(
                '/v1/apps',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body,
                },
                undefined,
                'application'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const application = readApplication(result.body)
            return application === null
                ? operationFailure(
                      ambiguousFailure(
                          'unexpected_response',
                          'Mastodon returned an invalid application registration'
                      )
                  )
                : operationSuccess(application)
        },

        async verifyCredentials(accessToken) {
            const result = await request(
                '/v1/accounts/verify_credentials',
                { method: 'GET' },
                accessToken,
                'read'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const account = readAccount(result.body)
            return account === null
                ? operationFailure(
                      retryableFailure(
                          'provider_failure',
                          'Mastodon returned an invalid account profile'
                      )
                  )
                : operationSuccess(account)
        },

        async uploadMedia(accessToken, input): Promise<MastodonMediaUploadOutcome> {
            if (input.contentType === 'video/mp4') {
                if (
                    !Number.isSafeInteger(input.size) ||
                    input.size <= 0 ||
                    input.size > MASTODON_MAX_VIDEO_BYTES
                )
                    return permanentFailure(
                        'invalid_input',
                        'The Mastodon video exceeds the portable video limit'
                    )
                const multipart = createVideoMultipart(input)
                const result = await request(
                    '/v2/media',
                    {
                        method: 'POST',
                        headers: {
                            'content-type': multipart.contentType,
                            'content-length': String(multipart.size),
                        },
                        body: multipart.stream,
                    },
                    accessToken,
                    'media'
                )
                await multipart.stream.cancel().catch(() => undefined)
                if ('failure' in result) return result.failure
                const attachment = readMediaAttachment(result.body)
                if (attachment === null || attachment.type !== 'video')
                    return ambiguousFailure(
                        'unexpected_response',
                        'Mastodon returned an invalid video attachment'
                    )
                return {
                    type: 'uploaded',
                    remoteMediaId: attachment.id,
                    ready: attachment.url !== null,
                }
            }
            let file: Blob
            try {
                file = await new Response(input.stream).blob()
            } catch {
                return {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    code: 'provider_failure',
                    errorMessage: 'The pinned Mastodon media could not be read',
                }
            }
            const form = new FormData()
            form.append('file', new Blob([file], { type: input.contentType }), input.filename)
            form.append('description', input.accessibilityText)
            const result = await request(
                '/v2/media',
                { method: 'POST', body: form },
                accessToken,
                'media'
            )
            if ('failure' in result) return result.failure
            const attachment = readMediaAttachment(result.body)
            if (attachment === null) {
                return ambiguousFailure(
                    'missing_media_id',
                    'Mastodon returned no media attachment identifier'
                )
            }
            return {
                type: 'uploaded',
                remoteMediaId: attachment.id,
                ready: attachment.url !== null,
            }
        },

        async getMedia(accessToken, mediaId) {
            const result = await request(
                `/v1/media/${encodeURIComponent(mediaId)}`,
                { method: 'GET' },
                accessToken,
                'read',
                mediaId
            )
            if ('failure' in result) return operationFailure(result.failure)
            if (result.response.status === 206)
                return operationSuccess({ id: mediaId, type: 'unknown', url: null })
            const attachment = readMediaAttachment(result.body)
            if (attachment !== null && attachment.id !== mediaId)
                return operationFailure(
                    permanentFailure(
                        'invalid_request',
                        'Mastodon returned another media attachment'
                    )
                )
            return attachment === null
                ? operationFailure(
                      retryableFailure(
                          'provider_failure',
                          'Mastodon returned an invalid media attachment'
                      )
                  )
                : operationSuccess(attachment)
        },

        async publishStatus(input): Promise<MastodonPublishOutcome> {
            if (input.signal?.aborted)
                return permanentFailure('invalid_input', 'The status was cancelled before dispatch')
            if (
                input.reply &&
                (!input.text.trim() ||
                    input.text.length > 500 ||
                    !/^\d+$/.test(input.reply.parentId) ||
                    !/^\d+$/.test(input.reply.accountId) ||
                    input.mediaIds.length > 0 ||
                    input.poll !== undefined ||
                    !['public', 'unlisted'].includes(input.visibility ?? ''))
            )
                return permanentFailure('invalid_input', 'Invalid Mastodon reply')
            if (
                input.poll !== undefined &&
                (input.mediaIds.length > 0 || mastodonPollError(input.poll) !== null)
            )
                return permanentFailure(
                    'invalid_input',
                    'A valid poll must not contain media attachments'
                )
            const reply = input.reply ?? input.threadReply
            if (
                input.threadReply &&
                (!input.text.trim() ||
                    input.text.length > 500 ||
                    !/^\d+$/.test(input.threadReply.parentId) ||
                    !/^\d+$/.test(input.threadReply.accountId) ||
                    input.mediaIds.length > 0 ||
                    input.poll !== undefined ||
                    !['public', 'unlisted', 'private'].includes(input.visibility ?? ''))
            )
                return permanentFailure('invalid_input', 'Invalid Mastodon thread reply')
            if (input.quoteId !== undefined && (!/^\d+$/.test(input.quoteId) || reply))
                return permanentFailure(
                    'invalid_input',
                    'A Mastodon quote needs a valid post and cannot also be a thread reply'
                )
            const body = new URLSearchParams({ status: input.text })
            if (input.quoteId) body.set('quoted_status_id', input.quoteId)
            if (input.quoteApprovalPolicy)
                body.set('quote_approval_policy', input.quoteApprovalPolicy)
            if (reply) body.set('in_reply_to_id', reply.parentId)
            for (const mediaId of input.mediaIds) body.append('media_ids[]', mediaId)
            if (input.poll !== undefined) {
                for (const option of input.poll.options) body.append('poll[options][]', option)
                body.set('poll[expires_in]', String(input.poll.expiresIn))
                body.set('poll[multiple]', String(input.poll.multiple ?? false))
                body.set('poll[hide_totals]', String(input.poll.hideTotals ?? false))
            }
            if (input.visibility !== undefined) body.set('visibility', input.visibility)
            if (input.sensitive !== undefined) body.set('sensitive', String(input.sensitive))
            if (input.spoilerText !== undefined) body.set('spoiler_text', input.spoilerText)
            if (input.language !== undefined) body.set('language', input.language)

            const result = await request(
                '/v1/statuses',
                {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                        'idempotency-key': input.idempotencyKey,
                    },
                    body,
                    signal: input.signal,
                },
                input.accessToken,
                'status'
            )
            if ('failure' in result) {
                if (
                    input.quoteId !== undefined &&
                    result.failure.type === 'permanent_failure' &&
                    ['forbidden', 'invalid_request'].includes(result.failure.code)
                )
                    return permanentFailure(
                        result.failure.code,
                        `Mastodon refused the quote. The author may limit who can quote the post. ${result.failure.errorMessage}`
                    )
                return result.failure
            }
            if (!isRecord(result.body)) {
                return ambiguousFailure('missing_post_id', 'Mastodon returned no status')
            }
            if (
                reply &&
                (result.body.in_reply_to_id !== reply.parentId ||
                    !isRecord(result.body.account) ||
                    result.body.account.id !== reply.accountId ||
                    result.body.visibility !== input.visibility)
            )
                return ambiguousFailure(
                    'unexpected_response',
                    'Mastodon did not confirm the requested reply'
                )
            if (
                input.poll !== undefined &&
                (!isRecord(result.body.poll) ||
                    readString(result.body.poll.id) === null ||
                    !Array.isArray(result.body.poll.options) ||
                    result.body.poll.options.length !== input.poll.options.length)
            )
                return ambiguousFailure(
                    'unexpected_response',
                    'Mastodon did not confirm the requested poll'
                )
            const externalId = readString(result.body.id)
            const externalUrl = result.body.url
            if (externalId === null || (externalUrl !== null && typeof externalUrl !== 'string')) {
                return ambiguousFailure('missing_post_id', 'Mastodon returned an invalid status')
            }
            return {
                type: 'published',
                externalId,
                ...(externalUrl === null ? {} : { externalUrl }),
            }
        },
    }
}
