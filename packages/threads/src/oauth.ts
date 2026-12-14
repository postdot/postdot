import {
    isThreadsAccessToken,
    isThreadsUserId,
    normalizeThreadsAccessToken,
    normalizeThreadsRedirectUri,
    normalizeThreadsUserId,
} from './auth'
import { THREADS_API_BASE_URL, THREADS_DEFAULT_TIMEOUT_MS, type ThreadsFetcher } from './contract'

/**
 * Fixed Threads OAuth hosts. They are never provider supplied. The token
 * exchange and refresh endpoints are unversioned: unlike the Graph API
 * calls under `/v1.0`, they live at the graph host root.
 */
export const THREADS_AUTHORIZE_URL = 'https://threads.net/oauth/authorize' as const
export const THREADS_TOKEN_URL = 'https://graph.threads.net/oauth/access_token' as const
export const THREADS_LONG_LIVED_TOKEN_URL =
    'https://graph.threads.net/access_token?grant_type=th_exchange_token' as const
export const THREADS_REFRESH_TOKEN_URL =
    'https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token' as const
export const THREADS_OAUTH_SCOPES = ['threads_basic', 'threads_content_publish'] as const

/** Token endpoints are unversioned, so a `/v1.0` API base loses its suffix. */
function tokenBaseUrl(options: ThreadsOAuthOptions): string {
    return (options.apiBaseUrl ?? THREADS_API_BASE_URL)
        .replace(/\/+$/u, '')
        .replace(/\/v1\.0$/u, '')
}
const maximumExpiresInSeconds = 31_536_000
const maximumResponseBytes = 65_536

export type ThreadsOAuthErrorCode =
    | 'invalid_input'
    | 'exchange_failed'
    | 'unauthorized'
    | 'token_invalid'
    | 'refresh_failed'

export class ThreadsOAuthError extends Error {
    constructor(readonly code: ThreadsOAuthErrorCode) {
        super(
            code === 'unauthorized' || code === 'token_invalid'
                ? 'Threads rejected the access token'
                : code === 'invalid_input'
                  ? 'Threads authorization input is invalid'
                  : code === 'refresh_failed'
                    ? 'Threads token refresh could not be completed'
                    : 'Threads authorization could not be completed'
        )
        this.name = 'ThreadsOAuthError'
    }
}

export interface ThreadsCodeExchange {
    readonly accessToken: string
    readonly userId: string
}

export interface ThreadsLongLivedToken {
    readonly accessToken: string
    readonly tokenType: 'bearer'
    readonly expiresInSeconds: number
    readonly expiresAt: number
}

export interface ThreadsOAuthOptions {
    readonly fetcher?: ThreadsFetcher
    readonly timeoutMs?: number
    readonly now?: () => number
    readonly apiBaseUrl?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readRequiredExpiration(value: unknown): number | null {
    const seconds =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && /^\d+$/u.test(value)
              ? Number(value)
              : Number.NaN
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > maximumExpiresInSeconds)
        return null
    return seconds
}

function carriesProviderError(value: Record<string, unknown>): boolean {
    return Object.hasOwn(value, 'error') || Object.hasOwn(value, 'errors')
}

/**
 * Builds the Threads authorization URL. The redirect URI must be HTTPS (or
 * loopback HTTP for local development) without a query or fragment.
 */
export function buildThreadsAuthorizeUrl(input: {
    readonly clientId: string
    readonly redirectUri: string
    readonly state?: string
    readonly scopes?: readonly string[]
}): string {
    if (!/^\d{1,64}$/u.test(input.clientId.trim())) {
        throw new ThreadsOAuthError('invalid_input')
    }
    let redirectUri: string
    try {
        redirectUri = normalizeThreadsRedirectUri(input.redirectUri)
    } catch {
        throw new ThreadsOAuthError('invalid_input')
    }
    const scopes = input.scopes ?? THREADS_OAUTH_SCOPES
    if (scopes.length === 0 || scopes.some(scope => !/^[\w.:-]+$/u.test(scope))) {
        throw new ThreadsOAuthError('invalid_input')
    }
    const url = new URL(THREADS_AUTHORIZE_URL)
    url.searchParams.set('client_id', input.clientId.trim())
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('scope', scopes.join(','))
    url.searchParams.set('response_type', 'code')
    if (input.state !== undefined && input.state.length > 0) {
        url.searchParams.set('state', input.state)
    }
    return url.toString()
}

async function callThreadsOAuth(
    options: ThreadsOAuthOptions,
    url: string,
    init: RequestInit,
    errorCode: ThreadsOAuthErrorCode
): Promise<Record<string, unknown>> {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? THREADS_DEFAULT_TIMEOUT_MS
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
        throw new ThreadsOAuthError('invalid_input')
    }
    let response: Response
    try {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        response = await fetcher(url, {
            ...init,
            signal,
            redirect: 'error',
            cache: 'no-store',
            credentials: 'omit',
            headers: { ...init.headers, accept: 'application/json' },
        })
    } catch {
        throw new ThreadsOAuthError(errorCode)
    }
    const contentLength = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(contentLength) && contentLength > maximumResponseBytes) {
        throw new ThreadsOAuthError(errorCode)
    }
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok || !isRecord(body) || carriesProviderError(body)) {
        // Meta OAuth error code 190 marks an expired or invalid token.
        if (isRecord(body) && isRecord(body.error) && body.error.code === 190) {
            throw new ThreadsOAuthError('unauthorized')
        }
        throw new ThreadsOAuthError(errorCode)
    }
    return body
}

function readLongLivedToken(
    body: Record<string, unknown>,
    now: () => number
): ThreadsLongLivedToken {
    if (!isThreadsAccessToken(body.access_token)) {
        throw new ThreadsOAuthError('token_invalid')
    }
    const expiresInSeconds = readRequiredExpiration(body.expires_in)
    if (expiresInSeconds === null) {
        throw new ThreadsOAuthError('token_invalid')
    }
    const tokenType = typeof body.token_type === 'string' ? body.token_type.toLowerCase() : ''
    if (tokenType !== 'bearer') {
        throw new ThreadsOAuthError('token_invalid')
    }
    const issuedAt = now()
    return {
        accessToken: body.access_token,
        tokenType: 'bearer',
        expiresInSeconds,
        expiresAt: issuedAt + expiresInSeconds * 1_000,
    }
}

/**
 * Exchanges an authorization code for a short-lived Threads access token
 * and the Threads user ID it belongs to.
 */
export async function exchangeThreadsAuthorizationCode(
    input: {
        readonly clientId: string
        readonly clientSecret: string
        readonly redirectUri: string
        readonly code: string
    },
    options: ThreadsOAuthOptions = {}
): Promise<ThreadsCodeExchange> {
    if (
        !/^\d{1,64}$/u.test(input.clientId.trim()) ||
        typeof input.code !== 'string' ||
        input.code.trim().length === 0
    ) {
        throw new ThreadsOAuthError('invalid_input')
    }
    let clientSecret: string
    let redirectUri: string
    try {
        clientSecret = normalizeThreadsAccessToken(input.clientSecret)
        redirectUri = normalizeThreadsRedirectUri(input.redirectUri)
    } catch {
        throw new ThreadsOAuthError('invalid_input')
    }
    const body = await callThreadsOAuth(
        options,
        THREADS_TOKEN_URL,
        {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: input.clientId.trim(),
                client_secret: clientSecret,
                grant_type: 'authorization_code',
                redirect_uri: redirectUri,
                code: input.code.trim(),
            }),
        },
        'exchange_failed'
    )
    if (!isThreadsAccessToken(body.access_token) || !isThreadsUserId(body.user_id)) {
        throw new ThreadsOAuthError('exchange_failed')
    }
    return {
        accessToken: body.access_token,
        userId: normalizeThreadsUserId(body.user_id),
    }
}

/**
 * Exchanges a short-lived Threads token for a long-lived one (about 60
 * days). The client secret travels in the query string because that is the
 * documented shape of this endpoint; it is never logged by this package.
 */
export async function exchangeThreadsLongLivedToken(
    input: { readonly clientSecret: string; readonly accessToken: string },
    options: ThreadsOAuthOptions = {}
): Promise<ThreadsLongLivedToken> {
    let clientSecret: string
    let accessToken: string
    try {
        clientSecret = normalizeThreadsAccessToken(input.clientSecret)
        accessToken = normalizeThreadsAccessToken(input.accessToken)
    } catch {
        throw new ThreadsOAuthError('invalid_input')
    }
    const url = `${tokenBaseUrl(options)}/access_token?grant_type=th_exchange_token&client_secret=${encodeURIComponent(clientSecret)}&access_token=${encodeURIComponent(accessToken)}`
    const body = await callThreadsOAuth(options, url, { method: 'GET' }, 'exchange_failed')
    return readLongLivedToken(body, options.now ?? Date.now)
}

/**
 * Refreshes a long-lived Threads token. Threads refreshes a token only once
 * it is at least a day old and not yet expired; the refresh needs no client
 * secret. Callers decide when a refresh is due.
 */
export async function refreshThreadsAccessToken(
    input: { readonly accessToken: string },
    options: ThreadsOAuthOptions = {}
): Promise<ThreadsLongLivedToken> {
    let accessToken: string
    try {
        accessToken = normalizeThreadsAccessToken(input.accessToken)
    } catch {
        throw new ThreadsOAuthError('invalid_input')
    }
    const url = `${tokenBaseUrl(options)}/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(accessToken)}`
    const body = await callThreadsOAuth(options, url, { method: 'GET' }, 'refresh_failed')
    return readLongLivedToken(body, options.now ?? Date.now)
}
