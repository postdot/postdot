import {
    TIKTOK_API_ORIGIN,
    classifyTikTokFailure,
    isRecord,
    readJsonCapped,
    readNonBlank,
    readTikTokData,
    readTikTokErrorCode,
    retryAfterMs,
    tiktokPermanent,
    tiktokRetryable,
    validTikTokToken,
    type TikTokFetcher,
    type TikTokResult,
} from './errors'

export const tiktokPublishingScopes = ['user.info.basic', 'video.publish', 'video.upload'] as const

const authorizeEndpoint = 'https://www.tiktok.com/v2/auth/authorize/'
const tokenEndpoint = `${TIKTOK_API_ORIGIN}/v2/oauth/token/`
const userInfoFields = 'open_id,union_id,avatar_url,display_name,username'

export interface TikTokTokenSet {
    readonly accessToken: string
    readonly refreshToken: string | null
    readonly expiresInSeconds: number | null
    readonly refreshExpiresInSeconds: number | null
    readonly scopes: readonly string[] | null
    readonly openId: string | null
    readonly tokenType: string
}

export interface TikTokProfile {
    readonly openId: string
    readonly unionId: string | null
    readonly avatarUrl: string | null
    readonly displayName: string | null
    readonly username: string | null
}

export interface TikTokClientCredentials {
    readonly clientKey: string
    readonly clientSecret: string
}

export function buildTikTokAuthorizeUrl(options: {
    readonly clientKey: string
    readonly redirectUri: string
    readonly state: string
    readonly scopes?: readonly string[]
    readonly codeChallenge?: string
}): string {
    const url = new URL(authorizeEndpoint)
    url.searchParams.set('client_key', options.clientKey)
    url.searchParams.set('scope', (options.scopes ?? tiktokPublishingScopes).join(','))
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('redirect_uri', options.redirectUri)
    url.searchParams.set('state', options.state)
    if (options.codeChallenge) {
        url.searchParams.set('code_challenge', options.codeChallenge)
        url.searchParams.set('code_challenge_method', 'S256')
    }
    return url.toString()
}

interface TikTokTokenRequestOptions {
    readonly clientKey: string
    readonly clientSecret: string
    readonly fetcher?: TikTokFetcher
    readonly signal?: AbortSignal
    readonly timeoutMs?: number
}

async function requestToken(
    options: TikTokTokenRequestOptions,
    form: URLSearchParams
): Promise<TikTokResult<TikTokTokenSet>> {
    if (!validTikTokToken(options.clientKey) || !validTikTokToken(options.clientSecret)) {
        return {
            ok: false,
            outcome: tiktokPermanent('invalid_input', 'TikTok client credentials are invalid'),
        }
    }
    const timeoutMs = options.timeoutMs ?? 30_000
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
        return {
            ok: false,
            outcome: tiktokPermanent('invalid_input', 'TikTok token timeout is invalid'),
        }
    }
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
                },
                body: form,
            })
        } catch {
            return {
                ok: false,
                outcome: options.signal?.aborted
                    ? tiktokRetryable('cancelled', 'The TikTok token request was cancelled')
                    : tiktokRetryable('retryable', 'TikTok is unavailable'),
            }
        }
        const envelope: unknown = await readJsonCapped(response)
        const errorCode = readTikTokErrorCode(envelope)
        if (!response.ok || errorCode !== null) {
            return {
                ok: false,
                outcome:
                    errorCode === 'invalid_grant' || errorCode === 'invalid_client'
                        ? tiktokPermanent(
                              errorCode === 'invalid_grant' ? 'unauthorized' : 'forbidden',
                              'TikTok rejected the token request'
                          )
                        : classifyTikTokFailure({
                              status: response.status,
                              errorCode,
                              writing: false,
                              retryAfterMs: retryAfterMs(response),
                          }),
            }
        }
        const tokens = parseTikTokTokenSet(envelope)
        if (tokens === null) {
            return {
                ok: false,
                outcome: tiktokRetryable(
                    'retryable',
                    'TikTok returned an unreadable token response'
                ),
            }
        }
        return { ok: true, value: tokens }
    } finally {
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onCallerAbort)
    }
}

function parseTikTokTokenSet(envelope: unknown): TikTokTokenSet | null {
    const data = readTikTokData(envelope)
    if (data === null) return null
    const accessToken = data.access_token
    if (!validTikTokToken(accessToken)) return null
    const scopesRaw = data.scope
    const scopes = typeof scopesRaw === 'string' ? scopesRaw.split(/[\s,]+/).filter(Boolean) : null
    return {
        accessToken,
        refreshToken: validTikTokToken(data.refresh_token) ? data.refresh_token : null,
        expiresInSeconds: readPositiveSeconds(data.expires_in),
        refreshExpiresInSeconds: readPositiveSeconds(data.refresh_expires_in),
        scopes,
        openId: readNonBlank(data.open_id),
        tokenType: readNonBlank(data.token_type) ?? 'Bearer',
    }
}

function readPositiveSeconds(value: unknown): number | null {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export async function exchangeTikTokCode(
    options: TikTokTokenRequestOptions & {
        readonly code: string
        readonly redirectUri: string
        readonly codeVerifier?: string
    }
): Promise<TikTokResult<TikTokTokenSet>> {
    if (!validTikTokToken(options.code) || !readNonBlank(options.redirectUri)) {
        return {
            ok: false,
            outcome: tiktokPermanent('invalid_input', 'TikTok authorization code input is invalid'),
        }
    }
    const form = new URLSearchParams({
        client_key: options.clientKey,
        client_secret: options.clientSecret,
        grant_type: 'authorization_code',
        code: options.code,
        redirect_uri: options.redirectUri,
    })
    if (options.codeVerifier) form.set('code_verifier', options.codeVerifier)
    return requestToken(options, form)
}

export async function refreshTikTokToken(
    options: TikTokTokenRequestOptions & { readonly refreshToken: string }
): Promise<TikTokResult<TikTokTokenSet>> {
    if (!validTikTokToken(options.refreshToken)) {
        return {
            ok: false,
            outcome: tiktokPermanent('invalid_input', 'TikTok refresh token input is invalid'),
        }
    }
    const form = new URLSearchParams({
        client_key: options.clientKey,
        client_secret: options.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: options.refreshToken,
    })
    return requestToken(options, form)
}

export async function readTikTokProfile(options: {
    readonly accessToken: string
    readonly fetcher?: TikTokFetcher
    readonly signal?: AbortSignal
    readonly timeoutMs?: number
}): Promise<TikTokResult<TikTokProfile>> {
    if (!validTikTokToken(options.accessToken)) {
        return {
            ok: false,
            outcome: tiktokPermanent('invalid_input', 'TikTok access token input is invalid'),
        }
    }
    const timeoutMs = options.timeoutMs ?? 30_000
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
        return {
            ok: false,
            outcome: tiktokPermanent('invalid_input', 'TikTok profile timeout is invalid'),
        }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onCallerAbort = () => controller.abort()
    options.signal?.addEventListener('abort', onCallerAbort, { once: true })
    try {
        let response: Response
        try {
            const url = new URL(`${TIKTOK_API_ORIGIN}/v2/user/info/`)
            url.searchParams.set('fields', userInfoFields)
            response = await (options.fetcher ?? fetch)(url, {
                method: 'GET',
                redirect: 'error',
                credentials: 'omit',
                signal: controller.signal,
                headers: {
                    authorization: `Bearer ${options.accessToken}`,
                    accept: 'application/json',
                },
            })
        } catch {
            return {
                ok: false,
                outcome: options.signal?.aborted
                    ? tiktokRetryable('cancelled', 'The TikTok profile request was cancelled')
                    : tiktokRetryable('retryable', 'TikTok is unavailable'),
            }
        }
        const envelope: unknown = await readJsonCapped(response)
        const errorCode = readTikTokErrorCode(envelope)
        if (!response.ok || errorCode !== null) {
            return {
                ok: false,
                outcome: classifyTikTokFailure({
                    status: response.status,
                    errorCode,
                    writing: false,
                    retryAfterMs: retryAfterMs(response),
                }),
            }
        }
        const data = readTikTokData(envelope)
        const openId = data === null ? null : readNonBlank(data.open_id)
        if (openId === null || openId.length > 255 || /\s/.test(openId)) {
            return {
                ok: false,
                outcome: tiktokRetryable('retryable', 'TikTok returned an unreadable profile'),
            }
        }
        return {
            ok: true,
            value: {
                openId,
                unionId: readNonBlank(data?.union_id),
                avatarUrl: readNullableHttpsUrl(data?.avatar_url),
                displayName: readNonBlank(data?.display_name),
                username: readNonBlank(data?.username),
            },
        }
    } finally {
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onCallerAbort)
    }
}

function readNullableHttpsUrl(value: unknown): string | null {
    const text = readNonBlank(value)
    if (text === null || text.length > 2048) return null
    try {
        const url = new URL(text)
        return url.protocol === 'https:' && url.username === '' && url.password === '' ? text : null
    } catch {
        return null
    }
}

/** Serializes client credentials for the encrypted credential provider session. */
export function serializeTikTokClientCredentials(credentials: TikTokClientCredentials): string {
    return JSON.stringify({
        clientKey: credentials.clientKey,
        clientSecret: credentials.clientSecret,
    })
}

export function parseTikTokClientCredentials(
    serialized: string | null | undefined
): TikTokClientCredentials | null {
    if (!serialized) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(serialized) as unknown
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null
    if (!validTikTokToken(parsed.clientKey) || !validTikTokToken(parsed.clientSecret)) return null
    return { clientKey: parsed.clientKey, clientSecret: parsed.clientSecret }
}

export function hasTikTokPublishingScopes(granted: readonly string[] | null | undefined): boolean {
    if (granted === null || granted === undefined) return true
    return tiktokPublishingScopes.every(scope => granted.includes(scope))
}
