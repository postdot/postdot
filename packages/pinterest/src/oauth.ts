import {
    isPinterestAccessToken,
    normalizePinterestAccessToken,
    redactPinterestSecret,
} from './auth'
import {
    PINTEREST_API_BASE_URL,
    PINTEREST_DEFAULT_TIMEOUT_MS,
    type PinterestFetcher,
    type PinterestOperationResult,
} from './contract'
import { readPinterestJsonCapped } from './publisher'

export const pinterestPublishingScopes = [
    'boards:read',
    'boards:write',
    'pins:read',
    'pins:write',
    'user_accounts:read',
] as const

const authorizeEndpoint = 'https://www.pinterest.com/oauth/'
const tokenEndpoint = `${PINTEREST_API_BASE_URL}/oauth/token`

export interface PinterestTokenSet {
    readonly accessToken: string
    readonly refreshToken: string | null
    readonly expiresInSeconds: number | null
    readonly tokenType: string
    readonly scopes: readonly string[] | null
}

export interface PinterestClientCredentials {
    readonly clientId: string
    readonly clientSecret: string
}

export function buildPinterestAuthorizeUrl(options: {
    readonly clientId: string
    readonly redirectUri: string
    readonly state: string
    readonly scopes?: readonly string[]
}): string {
    const url = new URL(authorizeEndpoint)
    url.searchParams.set('scope', (options.scopes ?? pinterestPublishingScopes).join(','))
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('client_id', options.clientId)
    url.searchParams.set('redirect_uri', options.redirectUri)
    url.searchParams.set('state', options.state)
    return url.toString()
}

interface PinterestTokenRequestOptions {
    readonly clientId: string
    readonly clientSecret: string
    readonly fetcher?: PinterestFetcher
    readonly signal?: AbortSignal
    readonly timeoutMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f || /\s/u.test(character)) return true
    }
    return false
}

function stripControls(value: string): string {
    let cleaned = ''
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        cleaned += code < 0x20 || code === 0x7f ? ' ' : character
    }
    return cleaned
}

function isTokenLike(value: string): boolean {
    return value.length > 0 && value.length <= 8_192 && !hasWhitespaceOrControl(value)
}

/**
 * Exchange an authorization code or a refresh token at the Pinterest token
 * endpoint. The client secret travels only in the Basic authorization header
 * and is scrubbed from any error summary that is returned.
 */
async function requestToken(
    options: PinterestTokenRequestOptions,
    form: URLSearchParams
): Promise<PinterestOperationResult<PinterestTokenSet>> {
    if (!isTokenLike(options.clientId) || !isTokenLike(options.clientSecret)) {
        return {
            kind: 'failure',
            outcome: {
                type: 'permanent_failure',
                effectOccurred: false,
                code: 'invalid_input',
                errorMessage: 'The Pinterest client credentials are invalid',
            },
        }
    }
    const timeoutMs = options.timeoutMs ?? PINTEREST_DEFAULT_TIMEOUT_MS
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
        return {
            kind: 'failure',
            outcome: {
                type: 'permanent_failure',
                effectOccurred: false,
                code: 'invalid_input',
                errorMessage: 'The Pinterest token timeout is invalid',
            },
        }
    }
    const basic = btoa(`${options.clientId}:${options.clientSecret}`)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onCallerAbort = () => controller.abort()
    options.signal?.addEventListener('abort', onCallerAbort, { once: true })
    try {
        let response: Response
        try {
            response = await (options.fetcher ?? fetch)(tokenEndpoint, {
                method: 'POST',
                redirect: 'error',
                credentials: 'omit',
                signal: controller.signal,
                headers: {
                    'content-type': 'application/x-www-form-urlencoded',
                    accept: 'application/json',
                    authorization: `Basic ${basic}`,
                },
                body: form,
            })
        } catch {
            return {
                kind: 'failure',
                outcome: {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    code: 'provider_failure',
                    errorMessage: 'Pinterest is unavailable',
                },
            }
        }
        const body = await readPinterestJsonCapped(response)
        if (!response.ok) {
            const summary =
                isRecord(body) && typeof body.message === 'string'
                    ? redactPinterestSecret(
                          stripControls(body.message).trim(),
                          options.clientSecret
                      ).slice(0, 200)
                    : ''
            const message =
                summary.length > 0 ? `Pinterest rejected the token request: ${summary}` : null
            if (response.status === 401 || response.status === 403) {
                return {
                    kind: 'failure',
                    outcome: {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        code: 'unauthorized',
                        errorMessage:
                            message ?? 'Pinterest rejected the client credentials or grant',
                    },
                }
            }
            if (response.status === 429) {
                return {
                    kind: 'failure',
                    outcome: {
                        type: 'retryable_failure',
                        effectOccurred: false,
                        code: 'rate_limited',
                        errorMessage: 'Pinterest rate-limited the token request; retry later',
                    },
                }
            }
            if (response.status >= 400 && response.status < 500) {
                return {
                    kind: 'failure',
                    outcome: {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        code: 'invalid_request',
                        errorMessage: message ?? 'Pinterest rejected the token request',
                    },
                }
            }
            return {
                kind: 'failure',
                outcome: {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    code: 'provider_failure',
                    errorMessage: 'Pinterest is unavailable',
                },
            }
        }
        if (!isRecord(body)) {
            return {
                kind: 'failure',
                outcome: {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    code: 'invalid_response',
                    errorMessage: 'Pinterest returned an invalid token response',
                },
            }
        }
        const accessTokenValue = readNonBlank(body.access_token)
        if (accessTokenValue === null || !isPinterestAccessToken(accessTokenValue)) {
            return {
                kind: 'failure',
                outcome: {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    code: 'invalid_response',
                    errorMessage: 'Pinterest returned an invalid token response',
                },
            }
        }
        const expiresIn = Number(body.expires_in)
        const scope = readNonBlank(body.scope)
        return {
            kind: 'success',
            value: {
                accessToken: normalizePinterestAccessToken(accessTokenValue),
                refreshToken: readNonBlank(body.refresh_token),
                expiresInSeconds:
                    Number.isFinite(expiresIn) && expiresIn > 0 ? Math.floor(expiresIn) : null,
                tokenType: readNonBlank(body.token_type) ?? 'bearer',
                scopes: scope === null ? null : scope.split(/\s+/u).filter(Boolean),
            },
        }
    } finally {
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onCallerAbort)
    }
}

export function exchangePinterestCode(
    options: PinterestTokenRequestOptions & {
        readonly code: string
        readonly redirectUri: string
    }
): Promise<PinterestOperationResult<PinterestTokenSet>> {
    const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code: options.code,
        redirect_uri: options.redirectUri,
    })
    return requestToken(options, form)
}

export function refreshPinterestToken(
    options: PinterestTokenRequestOptions & {
        readonly refreshToken: string
    }
): Promise<PinterestOperationResult<PinterestTokenSet>> {
    const form = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: options.refreshToken,
    })
    return requestToken(options, form)
}
