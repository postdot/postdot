import {
    clientSecretPost,
    createAuthorizationRequest,
    exchangeAuthorizationCode,
    isAuthorizationDeniedError,
    isInvalidOAuthGrant,
    refreshAccessToken,
    validateAuthorizationResponse,
    type OAuthFetcher,
    type OAuthTokenSet,
} from '@postdot/oauth'

import { requestFailure, type YouTubeRequestFailure } from './request-failure'

const google = {
    issuer: 'https://accounts.google.com',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
} as const
const channelEndpoint =
    'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=2'

export const youtubePublishingScopes = [
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube.readonly',
] as const

interface Credentials {
    clientId: string
    clientSecret: string
    signal?: AbortSignal
    fetcher?: OAuthFetcher
}

export interface YouTubeChannel {
    id: string
    title: string
}

function requestSignal(signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(30_000)
    return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export function startYouTubeAuthorization(options: { clientId: string; callbackUri: string }) {
    return createAuthorizationRequest({
        ...options,
        authorizationServer: google,
        scopes: youtubePublishingScopes,
        additionalParameters: { access_type: 'offline', prompt: 'consent select_account' },
    })
}

type ChannelReadFailure =
    | { kind: 'channel-missing' }
    | { kind: 'channel-ambiguous' }
    | YouTubeRequestFailure

export type YouTubeAuthorizationResult =
    | { kind: 'connected'; tokens: OAuthTokenSet; channel: YouTubeChannel }
    | { kind: 'access-denied' }
    | { kind: 'invalid-callback' }
    | { kind: 'missing-refresh-token' }
    | { kind: 'insufficient-scopes' }
    | ChannelReadFailure

export async function exchangeYouTubeAuthorization(
    options: Credentials & {
        callbackUri: string
        callbackParameters: URLSearchParams
        codeVerifier: string
        expectedState: string
    }
): Promise<YouTubeAuthorizationResult> {
    let callbackParameters: URLSearchParams
    try {
        callbackParameters = validateAuthorizationResponse({
            authorizationServer: google,
            clientId: options.clientId,
            parameters: options.callbackParameters,
            expectedState: options.expectedState,
        })
    } catch (error) {
        return { kind: isAuthorizationDeniedError(error) ? 'access-denied' : 'invalid-callback' }
    }

    try {
        const tokens = await exchangeAuthorizationCode({
            authorizationServer: google,
            clientId: options.clientId,
            clientAuthentication: clientSecretPost(options.clientSecret),
            callbackParameters,
            callbackUri: options.callbackUri,
            codeVerifier: options.codeVerifier,
            signal: requestSignal(options.signal),
            ...(options.fetcher ? { fetcher: options.fetcher } : {}),
        })
        if (!tokens.refreshToken) return { kind: 'missing-refresh-token' }
        if (!hasRequiredScopes(tokens)) return { kind: 'insufficient-scopes' }
        if (!hasUsableAccessToken(tokens)) return { kind: 'unconfirmed' }

        const channel = await readYouTubeChannel({
            accessToken: tokens.accessToken,
            signal: options.signal,
            fetcher: options.fetcher,
        })
        return channel.kind === 'found'
            ? { kind: 'connected', tokens, channel: channel.channel }
            : channel
    } catch {
        return { kind: 'unconfirmed' }
    }
}

export type YouTubeRefreshResult =
    | { kind: 'refreshed'; tokens: OAuthTokenSet }
    | { kind: 'reconnect-required' }
    | { kind: 'unavailable' }

export async function refreshYouTubeAuthorization(
    options: Credentials & { refreshToken: string }
): Promise<YouTubeRefreshResult> {
    try {
        const tokens = await refreshAccessToken({
            authorizationServer: google,
            clientId: options.clientId,
            clientAuthentication: clientSecretPost(options.clientSecret),
            refreshToken: options.refreshToken,
            signal: requestSignal(options.signal),
            ...(options.fetcher ? { fetcher: options.fetcher } : {}),
        })
        if (!hasRequiredScopes(tokens) || !hasUsableAccessToken(tokens))
            return { kind: 'reconnect-required' }
        return {
            kind: 'refreshed',
            tokens: { ...tokens, refreshToken: tokens.refreshToken ?? options.refreshToken },
        }
    } catch (error) {
        return isInvalidOAuthGrant(error) ? { kind: 'reconnect-required' } : { kind: 'unavailable' }
    }
}

export async function readYouTubeChannel(options: {
    accessToken: string
    signal?: AbortSignal | undefined
    fetcher?: ((url: string, init: RequestInit) => Promise<Response>) | undefined
}): Promise<{ kind: 'found'; channel: YouTubeChannel } | ChannelReadFailure> {
    try {
        const response = await (options.fetcher ?? fetch)(channelEndpoint, {
            headers: { Authorization: `Bearer ${options.accessToken}` },
            redirect: 'error',
            credentials: 'omit',
            signal: requestSignal(options.signal),
        })
        if (!response.ok) return await requestFailure(response)
        const data = (await response.json()) as {
            items?: { id?: unknown; snippet?: { title?: unknown } }[]
            nextPageToken?: unknown
        }
        if (!Array.isArray(data?.items)) return { kind: 'unconfirmed' }
        if (data.items.length > 1 || data.nextPageToken) return { kind: 'channel-ambiguous' }
        if (data.items.length === 0) return { kind: 'channel-missing' }
        const item = data.items[0]
        if (
            typeof item?.id !== 'string' ||
            !/^UC[A-Za-z0-9_-]{22}$/.test(item.id) ||
            typeof item.snippet?.title !== 'string' ||
            item.snippet.title.trim().length === 0
        ) {
            return { kind: 'unconfirmed' }
        }
        return { kind: 'found', channel: { id: item.id, title: item.snippet.title } }
    } catch {
        return { kind: 'unconfirmed' }
    }
}

function hasRequiredScopes({ scopes }: OAuthTokenSet) {
    // RFC 6749 permits omission when the granted scope matches the request.
    return scopes === null || youtubePublishingScopes.every(scope => scopes.includes(scope))
}

function hasUsableAccessToken(tokens: OAuthTokenSet) {
    return (
        tokens.tokenType.toLowerCase() === 'bearer' &&
        tokens.expiresInSeconds !== null &&
        tokens.expiresInSeconds > 0
    )
}
