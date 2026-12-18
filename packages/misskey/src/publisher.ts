import { normalizeMisskeyAccessToken, normalizeMisskeySiteUrl } from './auth'
import {
    MISSKEY_DEFAULT_TIMEOUT_MS,
    MISSKEY_MAX_CW_LENGTH,
    MISSKEY_MAX_TEXT_LENGTH,
    misskeyVisibilities,
    type MisskeyAccount,
    type MisskeyFetcher,
    type MisskeyOperationFailure,
    type MisskeyOperationResult,
    type MisskeyPublisher,
    type MisskeyPublisherOptions,
    type MisskeyPublishOutcome,
    type PublishMisskeyNoteInput,
    type VerifyMisskeyConnectionInput,
} from './contract'
import { misskeyPollError } from './poll'

function operationSuccess<Value>(value: Value): MisskeyOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: MisskeyOperationFailure): MisskeyOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<MisskeyOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<MisskeyOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<MisskeyOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<MisskeyOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<MisskeyOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<MisskeyOperationFailure, { readonly type: 'ambiguous' }> {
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

function readMisskeyErrorCode(body: unknown): string | null {
    if (!isRecord(body) || !isRecord(body.error)) return null
    return readNonBlank(body.error.code)
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Misskey timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: MisskeyFetcher, timeoutMs: number): MisskeyFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

const AUTHENTICATION_CODES = new Set(['AUTHENTICATION_FAILED', 'NO_SUCH_USER'])
const FORBIDDEN_CODES = new Set(['ACCESS_DENIED', 'PERMISSION_DENIED'])

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'publish'
): MisskeyOperationFailure {
    const code = readMisskeyErrorCode(body)
    if (code !== null && AUTHENTICATION_CODES.has(code)) {
        return permanentFailure('authentication_required', 'Misskey rejected the access token')
    }
    if (code !== null && FORBIDDEN_CODES.has(code)) {
        return permanentFailure('forbidden', 'Misskey denied permission for this request')
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'Misskey redirected the request; check the server URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Misskey redirected the request; check the server URL'
              )
    }
    if (status === 401) {
        return permanentFailure('authentication_required', 'Misskey rejected the access token')
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'Misskey denied permission for this request')
    }
    if (status === 404) {
        return permanentFailure('site_not_found', 'Misskey API is unreachable at that server URL')
    }
    if (status === 400 || status === 413 || status === 422) {
        return permanentFailure('invalid_request', 'Misskey rejected the request')
    }
    if (status === 429) {
        return retryableFailure('rate_limited', 'Misskey rate-limited the request')
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Misskey did not confirm the note outcome')
            : retryableFailure('provider_failure', 'Misskey could not verify the account')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Misskey did not confirm the note outcome')
        : retryableFailure('provider_failure', 'Misskey returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): MisskeyOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Misskey note request timed out' : 'The Misskey note outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The Misskey account request timed out' : 'Misskey could not verify the account'
    )
}

function readMisskeyAccount(value: unknown, siteUrl: string): MisskeyAccount | null {
    if (!isRecord(value)) return null
    const id =
        typeof value.id === 'string' && value.id.trim().length > 0
            ? value.id.trim()
            : typeof value.id === 'number' && Number.isSafeInteger(value.id)
              ? String(value.id)
              : null
    const username = readNonBlank(value.username)
    if (id === null || username === null) return null
    const name = readNonBlank(value.name)
    return {
        accountId: id,
        handle: username,
        displayName: name ?? username,
        siteUrl,
    }
}

export function createMisskeyPublisher(options: MisskeyPublisherOptions): MisskeyPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Misskey fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? MISSKEY_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        siteUrl: string,
        path: string,
        body: Record<string, unknown>,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: MisskeyOperationFailure }> {
        try {
            const response = await fetcher(`${siteUrl}${path}`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    accept: 'application/json',
                    'user-agent': 'Postdot/0.1',
                },
                body: JSON.stringify(body),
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

    return {
        async verifyAccount(input) {
            let siteUrl: string
            try {
                siteUrl = normalizeMisskeySiteUrl(input.siteUrl)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Misskey server URL is invalid')
                )
            }
            let accessToken: string
            try {
                accessToken = normalizeMisskeyAccessToken(input.accessToken)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Misskey access token is invalid')
                )
            }
            const result = await request(siteUrl, '/api/i', { i: accessToken }, 'read')
            if ('failure' in result) return operationFailure(result.failure)
            const account = readMisskeyAccount(result.body, siteUrl)
            if (account === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Misskey returned an invalid account')
                )
            }
            return operationSuccess(account)
        },

        async publishNote(input: PublishMisskeyNoteInput): Promise<MisskeyPublishOutcome> {
            let siteUrl: string
            try {
                siteUrl = normalizeMisskeySiteUrl(input.siteUrl)
            } catch {
                return permanentFailure('invalid_input', 'The Misskey server URL is invalid')
            }
            let accessToken: string
            try {
                accessToken = normalizeMisskeyAccessToken(input.accessToken)
            } catch {
                return permanentFailure('invalid_input', 'The Misskey access token is invalid')
            }
            if (
                typeof input.text !== 'string' ||
                input.text.trim().length === 0 ||
                input.text.length > MISSKEY_MAX_TEXT_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Misskey note text is invalid')
            }
            const visibility = input.visibility ?? 'public'
            if (!(misskeyVisibilities as readonly string[]).includes(visibility)) {
                return permanentFailure('invalid_input', 'The Misskey note visibility is invalid')
            }

            let cw: string | undefined
            if (input.cw !== undefined) {
                const trimmed = input.cw.trim()
                if (trimmed.length === 0 || trimmed.length > MISSKEY_MAX_CW_LENGTH) {
                    return permanentFailure(
                        'invalid_input',
                        'The Misskey content warning is invalid'
                    )
                }
                cw = trimmed
            }

            let localOnly = false
            if (input.localOnly !== undefined) {
                if (typeof input.localOnly !== 'boolean') {
                    return permanentFailure(
                        'invalid_input',
                        'The Misskey local only option is invalid'
                    )
                }
                localOnly = input.localOnly
            }

            let pollPayload: Record<string, unknown> | undefined
            if (input.poll !== undefined) {
                const pollError = misskeyPollError(input.poll)
                if (pollError !== null) {
                    return permanentFailure('invalid_input', pollError)
                }
                pollPayload = {
                    choices: input.poll.choices,
                    ...(input.poll.multiple === undefined ? {} : { multiple: input.poll.multiple }),
                    ...(input.poll.expiredAfter === undefined
                        ? {}
                        : { expiredAfter: input.poll.expiredAfter }),
                }
            }

            const payload: Record<string, unknown> = {
                i: accessToken,
                text: input.text,
                visibility,
                ...(cw === undefined ? {} : { cw }),
                ...(localOnly ? { localOnly: true } : {}),
                ...(pollPayload === undefined ? {} : { poll: pollPayload }),
            }
            const result = await request(siteUrl, '/api/notes/create', payload, 'publish')
            if ('failure' in result) return result.failure
            if (!isRecord(result.body) || !isRecord(result.body.createdNote)) {
                return ambiguousFailure('missing_note_id', 'Misskey returned no note identifier')
            }
            const noteId = readNonBlank(result.body.createdNote.id)
            if (noteId === null) {
                return ambiguousFailure('missing_note_id', 'Misskey returned no note identifier')
            }
            return {
                type: 'published',
                externalId: noteId,
                externalUrl: `${siteUrl}/notes/${encodeURIComponent(noteId)}`,
            }
        },
    }
}

export function verifyMisskeyConnection(
    input: VerifyMisskeyConnectionInput & {
        readonly fetcher: MisskeyFetcher
        readonly timeoutMs?: number
    }
): Promise<MisskeyOperationResult<MisskeyAccount>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMisskeyPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyAccount(rest)
}

export function publishMisskeyNote(
    input: PublishMisskeyNoteInput & {
        readonly fetcher: MisskeyFetcher
        readonly timeoutMs?: number
    }
): Promise<MisskeyPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMisskeyPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishNote(rest)
}
