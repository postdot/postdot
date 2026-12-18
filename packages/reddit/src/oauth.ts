import {
    normalizeRedditAccessToken,
    normalizeRedditApiBaseUrl,
    normalizeRedditClientSecret,
} from './auth'
import {
    REDDIT_DEFAULT_TIMEOUT_MS,
    REDDIT_MAX_REFRESH_TOKEN_LENGTH,
    REDDIT_OAUTH_BASE_URL,
    REDDIT_USER_AGENT,
    type RedditFetcher,
    type RedditOperationFailure,
    type RedditOperationResult,
} from './contract'

export const REDDIT_DEFAULT_SCOPES = ['identity', 'submit'] as const

export interface BuildRedditAuthorizeUrlInput {
    readonly clientId: string
    readonly redirectUri: string
    readonly state: string
    readonly scopes?: readonly string[]
    readonly duration?: 'permanent' | 'temporary'
    readonly oauthBaseUrl?: string
}

export interface RedditTokenSet {
    readonly accessToken: string
    readonly refreshToken: string | null
    readonly expiresInSeconds: number | null
    readonly scope: string | null
    readonly tokenType: string | null
}

export interface ExchangeRedditCodeInput {
    readonly clientId: string
    readonly clientSecret: string
    readonly code: string
    readonly redirectUri: string
    readonly fetcher: RedditFetcher
    readonly oauthBaseUrl?: string
    readonly timeoutMs?: number
}

export interface RefreshRedditTokenInput {
    readonly clientId: string
    readonly clientSecret: string
    readonly refreshToken: string
    readonly fetcher: RedditFetcher
    readonly oauthBaseUrl?: string
    readonly timeoutMs?: number
}

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
    }
    return /\s/u.test(value)
}

function normalizeClientId(value: string): string {
    const clientId = value.trim()
    if (clientId.length === 0 || clientId.length > 256 || hasWhitespaceOrControl(clientId)) {
        throw new TypeError('Reddit client ID is invalid')
    }
    return clientId
}

function normalizeState(value: string): string {
    const state = value.trim()
    if (state.length === 0 || state.length > 512 || hasWhitespaceOrControl(state)) {
        throw new TypeError('Reddit OAuth state is invalid')
    }
    return state
}

function normalizeRedirectUri(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact.length > 2_048) {
        throw new TypeError('Reddit redirect URI is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Reddit redirect URI is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
    if (
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
        url.username.length > 0 ||
        url.password.length > 0
    ) {
        throw new TypeError('Reddit redirect URI must use HTTPS without credentials')
    }
    return exact
}

const SCOPE_PATTERN = /^[a-z0-9_]+$/u

function normalizeScopes(scopes: readonly string[] | undefined): string[] {
    const requested =
        scopes === undefined || scopes.length === 0 ? [...REDDIT_DEFAULT_SCOPES] : scopes
    const normalized: string[] = []
    for (const scope of requested) {
        const trimmed = typeof scope === 'string' ? scope.trim() : ''
        if (!SCOPE_PATTERN.test(trimmed)) {
            throw new TypeError('Reddit OAuth scope is invalid')
        }
        if (!normalized.includes(trimmed)) normalized.push(trimmed)
    }
    if (normalized.length === 0) {
        throw new TypeError('Reddit OAuth scope is invalid')
    }
    return normalized
}

/**
 * Build the Reddit authorization URL for a classic web app. The default
 * scopes are `identity` and `submit`, and the default duration is
 * `permanent` so Reddit issues a refresh token with the access token.
 */
export function buildRedditAuthorizeUrl(input: BuildRedditAuthorizeUrlInput): string {
    const clientId = normalizeClientId(input.clientId)
    const redirectUri = normalizeRedirectUri(input.redirectUri)
    const state = normalizeState(input.state)
    const scopes = normalizeScopes(input.scopes)
    const duration = input.duration ?? 'permanent'
    if (duration !== 'permanent' && duration !== 'temporary') {
        throw new TypeError('Reddit OAuth duration is invalid')
    }
    const baseUrl = normalizeRedditApiBaseUrl(input.oauthBaseUrl ?? REDDIT_OAUTH_BASE_URL)
    const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        state,
        redirect_uri: redirectUri,
        duration,
        scope: scopes.join(' '),
    })
    return `${baseUrl}/api/v1/authorize?${params.toString()}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function retryableFailure(
    code: Extract<RedditOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<RedditOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<RedditOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<RedditOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

async function readJsonBody(response: Response): Promise<unknown> {
    const text = await response.text().catch(() => null)
    if (text === null || text.length > 65_536) return null
    try {
        return JSON.parse(text) as unknown
    } catch {
        return null
    }
}

function readRetryAfterSeconds(response: Response): string | null {
    const value = response.headers.get('retry-after')
    if (value === null) return null
    const trimmed = value.trim()
    return /^\d+$/u.test(trimmed) ? trimmed : null
}

function classifyTokenResponse(
    response: Response,
    body: unknown,
    secrets: readonly string[]
): RedditOperationFailure {
    const errorCode = isRecord(body) ? readNonBlank(body.error) : null
    const detail = errorCode === null ? '' : ` (${errorCode})`
    const status = response.status
    if (status === 401 || errorCode === 'invalid_grant') {
        return permanentFailure(
            'authentication_required',
            `Reddit rejected the OAuth credentials${detail}; reconnect the channel`
        )
    }
    if (status === 429) {
        const retryAfter = readRetryAfterSeconds(response)
        return retryableFailure(
            'rate_limited',
            retryAfter === null
                ? 'Reddit rate-limited the token request; retry later'
                : `Reddit rate-limited the token request; retry after ${retryAfter} seconds`
        )
    }
    if (status >= 400 && status < 500) {
        return permanentFailure(
            'authentication_required',
            `Reddit rejected the OAuth token request${detail}${secrets.length === 0 ? '' : '; reconnect the channel'}`
        )
    }
    if (status >= 500) {
        return retryableFailure('provider_failure', 'Reddit could not complete the token request')
    }
    return retryableFailure('invalid_response', 'Reddit returned an invalid token response')
}

function normalizeTimeout(value: number | undefined): number {
    if (value === undefined) return REDDIT_DEFAULT_TIMEOUT_MS
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Reddit timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: RedditFetcher, timeoutMs: number): RedditFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

async function requestToken(input: {
    readonly clientId: string
    readonly clientSecret: string
    readonly body: URLSearchParams
    readonly fetcher: RedditFetcher
    readonly oauthBaseUrl?: string
    readonly timeoutMs?: number
}): Promise<RedditOperationResult<RedditTokenSet>> {
    if (typeof input.fetcher !== 'function') {
        throw new TypeError('Reddit fetcher is required')
    }
    let clientId: string
    let clientSecret: string
    try {
        clientId = normalizeClientId(input.clientId)
        clientSecret = normalizeRedditClientSecret(input.clientSecret)
    } catch {
        return {
            kind: 'failure',
            outcome: permanentFailure(
                'invalid_input',
                'The Reddit OAuth client credentials are invalid'
            ),
        }
    }
    let baseUrl: string
    try {
        baseUrl = normalizeRedditApiBaseUrl(input.oauthBaseUrl ?? REDDIT_OAUTH_BASE_URL)
    } catch {
        return {
            kind: 'failure',
            outcome: permanentFailure('invalid_input', 'The Reddit OAuth base URL is invalid'),
        }
    }
    const fetcher = withTimeout(input.fetcher, normalizeTimeout(input.timeoutMs))
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf-8').toString('base64')
    let response: Response
    try {
        response = await fetcher(`${baseUrl}/api/v1/access_token`, {
            method: 'POST',
            headers: {
                authorization: `Basic ${basic}`,
                'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
                accept: 'application/json',
                'user-agent': REDDIT_USER_AGENT,
            },
            body: input.body.toString(),
            redirect: 'error',
            cache: 'no-store',
            credentials: 'omit',
        })
    } catch (error) {
        const isAbort =
            (error instanceof DOMException || error instanceof Error) &&
            (error.name === 'AbortError' || error.name === 'TimeoutError')
        return {
            kind: 'failure',
            outcome: retryableFailure(
                'provider_failure',
                isAbort
                    ? 'The Reddit token request timed out'
                    : 'Reddit could not complete the token request'
            ),
        }
    }
    const body = await readJsonBody(response)
    if (!response.ok) {
        return { kind: 'failure', outcome: classifyTokenResponse(response, body, [clientSecret]) }
    }
    if (!isRecord(body)) {
        return {
            kind: 'failure',
            outcome: retryableFailure(
                'invalid_response',
                'Reddit returned an invalid token response'
            ),
        }
    }
    let accessToken: string
    try {
        accessToken = normalizeRedditAccessToken(readNonBlank(body.access_token) ?? '')
    } catch {
        return {
            kind: 'failure',
            outcome: retryableFailure(
                'invalid_response',
                'Reddit returned an invalid token response'
            ),
        }
    }
    const rawRefresh = readNonBlank(body.refresh_token)
    let refreshToken: string | null = null
    if (rawRefresh !== null) {
        if (
            rawRefresh.length > REDDIT_MAX_REFRESH_TOKEN_LENGTH ||
            hasWhitespaceOrControl(rawRefresh)
        ) {
            return {
                kind: 'failure',
                outcome: retryableFailure(
                    'invalid_response',
                    'Reddit returned an invalid token response'
                ),
            }
        }
        refreshToken = rawRefresh
    }
    const expiresInSeconds =
        typeof body.expires_in === 'number' &&
        Number.isSafeInteger(body.expires_in) &&
        body.expires_in > 0
            ? body.expires_in
            : null
    return {
        kind: 'success',
        value: {
            accessToken,
            refreshToken,
            expiresInSeconds,
            scope: readNonBlank(body.scope),
            tokenType: readNonBlank(body.token_type),
        },
    }
}

/**
 * Exchange an authorization code for Reddit tokens at
 * `https://www.reddit.com/api/v1/access_token` using Basic client auth.
 */
export function exchangeRedditCode(
    input: ExchangeRedditCodeInput
): Promise<RedditOperationResult<RedditTokenSet>> {
    const code = typeof input.code === 'string' ? input.code.trim() : ''
    let redirectUri: string
    try {
        if (code.length === 0 || hasWhitespaceOrControl(code)) {
            throw new TypeError('Reddit authorization code is invalid')
        }
        redirectUri = normalizeRedirectUri(input.redirectUri)
    } catch {
        return Promise.resolve({
            kind: 'failure',
            outcome: permanentFailure(
                'invalid_input',
                'The Reddit authorization code or redirect URI is invalid'
            ),
        })
    }
    return requestToken({
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        fetcher: input.fetcher,
        oauthBaseUrl: input.oauthBaseUrl,
        timeoutMs: input.timeoutMs,
        body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
        }),
    })
}

/**
 * Refresh a Reddit access token. Where Reddit returns no new refresh token,
 * the caller keeps the stored refresh token.
 */
export function refreshRedditToken(
    input: RefreshRedditTokenInput
): Promise<RedditOperationResult<RedditTokenSet>> {
    const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : ''
    if (
        refreshToken.length === 0 ||
        refreshToken.length > REDDIT_MAX_REFRESH_TOKEN_LENGTH ||
        hasWhitespaceOrControl(refreshToken)
    ) {
        return Promise.resolve({
            kind: 'failure',
            outcome: permanentFailure('invalid_input', 'The Reddit refresh token is invalid'),
        })
    }
    return requestToken({
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        fetcher: input.fetcher,
        oauthBaseUrl: input.oauthBaseUrl,
        timeoutMs: input.timeoutMs,
        body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
        }),
    })
}
