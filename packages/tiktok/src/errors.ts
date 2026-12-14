import type { ExternalEffectOutcome } from '@postdot/core'

export const TIKTOK_PROVIDER = 'tiktok' as const
export const TIKTOK_API_ORIGIN = 'https://open.tiktokapis.com'
/** Conservative cap below any documented TikTok response size. */
export const TIKTOK_MAX_RESPONSE_BYTES = 1_048_576

export type TikTokFailureCode =
    | 'unauthorized'
    | 'forbidden'
    | 'rate_limited'
    | 'invalid_content'
    | 'invalid_input'
    | 'retryable'
    | 'ambiguous'
    | 'cancelled'

export type TikTokFailure = Exclude<ExternalEffectOutcome, { readonly type: 'published' }> & {
    readonly code: TikTokFailureCode
}

export type TikTokResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly outcome: TikTokFailure }

export type TikTokFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export function tiktokPermanent(
    code: TikTokFailureCode,
    errorMessage: string
): Extract<TikTokFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

export function tiktokRetryable(
    code: TikTokFailureCode,
    errorMessage: string
): Extract<TikTokFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

export function tiktokAmbiguous(
    code: TikTokFailureCode,
    errorMessage: string
): Extract<TikTokFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

export function tiktokDeferred(
    code: TikTokFailureCode,
    errorMessage: string,
    resumeAfterMs: number
): Extract<TikTokFailure, { readonly type: 'deferred' }> {
    return { type: 'deferred', effectOccurred: false, code, errorMessage, resumeAfterMs }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value !== 'object' || value === null ? false : !Array.isArray(value)
}

export function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

export function validTikTokToken(value: unknown): value is string {
    return typeof value === 'string' && /^[\x21-\x7e]{1,4096}$/.test(value)
}

export function codePointLength(value: string): number {
    return Array.from(value).length
}

export function retryAfterMs(response: Response): number | null {
    const value = response.headers.get('retry-after')
    if (value === null) return null
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
        const seconds = Number(trimmed)
        return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds * 1000 : null
    }
    const at = Date.parse(trimmed)
    return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null
}

/** Reads a JSON body under a byte cap. Returns null when the body is unreadable or too large. */
export async function readJsonCapped(
    response: Response,
    maxBytes: number = TIKTOK_MAX_RESPONSE_BYTES
): Promise<unknown> {
    const reader = response.body?.getReader()
    if (!reader) return null
    const buffer = new Uint8Array(maxBytes)
    let size = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (value.byteLength > buffer.byteLength - size) return null
            buffer.set(value, size)
            size += value.byteLength
        }
        if (size === 0) return null
        return JSON.parse(new TextDecoder().decode(buffer.subarray(0, size))) as unknown
    } catch {
        return null
    } finally {
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
    }
}

const unauthorizedCodes = new Set([
    'access_token_invalid',
    'invalid_access_token',
    'oauth_access_token_invalid',
    'token_expired',
    'access_token_expired',
])

const forbiddenCodes = new Set([
    'permission_denied',
    'insufficient_permission',
    'insufficient_permissions',
    'scope_denied',
    'unauthorized_client',
    'client_blocked',
    'app_blocked',
])

const rateLimitedCodes = new Set(['rate_limit_exceeded', 'too_many_requests', 'rate_limited'])

const invalidContentCodes = new Set([
    'invalid_param',
    'invalid_params',
    'invalid_content',
    'content_blocked',
    'video_too_long',
    'video_too_large',
    'invalid_video',
    'invalid_photo',
    'privacy_level_not_allowed',
])

/**
 * Classifies a failed TikTok call. A structured error on an HTTP 4xx response
 * proves a write did not happen; anything else on a write stays ambiguous.
 */
export function classifyTikTokFailure(input: {
    readonly status: number | null
    readonly errorCode: string | null
    readonly writing: boolean
    readonly retryAfterMs?: number | null
}): TikTokFailure {
    const code = input.errorCode?.toLowerCase() ?? null
    const provider = 'TikTok'
    if (
        input.status === 401 ||
        (code !== null && (unauthorizedCodes.has(code) || code.includes('access_token')))
    ) {
        return tiktokPermanent('unauthorized', `${provider} rejected the access token`)
    }
    if (
        input.status === 429 ||
        (code !== null && (rateLimitedCodes.has(code) || code.includes('rate_limit')))
    ) {
        const delay = input.retryAfterMs ?? null
        if (delay !== null && Number.isSafeInteger(delay) && delay >= 0) {
            return input.writing
                ? tiktokDeferred(
                      'rate_limited',
                      `${provider} temporarily limited publishing`,
                      delay
                  )
                : tiktokRetryable('rate_limited', `${provider} temporarily limited the request`)
        }
        return input.writing
            ? tiktokRetryable('rate_limited', `${provider} temporarily limited publishing`)
            : tiktokRetryable('rate_limited', `${provider} temporarily limited the request`)
    }
    if (
        input.status === 403 ||
        (code !== null &&
            (forbiddenCodes.has(code) || code.includes('permission') || code.includes('forbidden')))
    ) {
        return tiktokPermanent('forbidden', `${provider} denied the requested access`)
    }
    if (
        (input.status !== null && input.status >= 400 && input.status < 500) ||
        (code !== null && invalidContentCodes.has(code))
    ) {
        return tiktokPermanent('invalid_content', `${provider} rejected the content or request`)
    }
    if (input.writing) {
        return tiktokAmbiguous(
            'ambiguous',
            'The TikTok write outcome is unknown; inspect it before retrying'
        )
    }
    return tiktokRetryable('retryable', `${provider} is unavailable`)
}

export function readTikTokErrorCode(envelope: unknown): string | null {
    if (!isRecord(envelope)) return null
    const error = envelope.error
    if (typeof error === 'string') return readNonBlank(error)
    if (!isRecord(error)) return null
    const code = readNonBlank(error.code)
    return code === null || code.toLowerCase() === 'ok' ? null : code
}

export function readTikTokData(envelope: unknown): Record<string, unknown> | null {
    if (!isRecord(envelope)) return null
    if (isRecord(envelope.data)) return envelope.data
    return envelope
}
