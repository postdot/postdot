import { describe, expect, test } from 'bun:test'

import type { TikTokFetcher } from './errors'
import {
    buildTikTokAuthorizeUrl,
    exchangeTikTokCode,
    hasTikTokPublishingScopes,
    parseTikTokClientCredentials,
    readTikTokProfile,
    refreshTikTokToken,
    serializeTikTokClientCredentials,
    tiktokPublishingScopes,
} from './oauth'

describe('buildTikTokAuthorizeUrl', () => {
    test('builds a Login Kit URL with publishing scopes and PKCE', () => {
        const url = new URL(
            buildTikTokAuthorizeUrl({
                clientKey: 'client-key-1',
                redirectUri: 'https://postdot.example.test/api/oauth/tiktok/callback',
                state: 'state-abc',
                codeChallenge: 'challenge-xyz',
            })
        )
        expect(url.origin + url.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/')
        expect(url.searchParams.get('client_key')).toBe('client-key-1')
        expect(url.searchParams.get('scope')).toBe(tiktokPublishingScopes.join(','))
        expect(url.searchParams.get('response_type')).toBe('code')
        expect(url.searchParams.get('redirect_uri')).toBe(
            'https://postdot.example.test/api/oauth/tiktok/callback'
        )
        expect(url.searchParams.get('state')).toBe('state-abc')
        expect(url.searchParams.get('code_challenge')).toBe('challenge-xyz')
        expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    })
})

function recordingFetcher(respond: (url: URL, init: RequestInit) => Response | Promise<Response>): {
    fetcher: TikTokFetcher
    calls: { url: URL; init: RequestInit }[]
} {
    const calls: { url: URL; init: RequestInit }[] = []
    const fetcher: TikTokFetcher = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        const resolvedInit = init ?? {}
        calls.push({ url, init: resolvedInit })
        return respond(url, resolvedInit)
    }
    return { fetcher, calls }
}

describe('exchangeTikTokCode', () => {
    test('posts the authorization code grant and parses tokens', async () => {
        const { fetcher, calls } = recordingFetcher(() =>
            Response.json({
                access_token: 'access-token-1',
                refresh_token: 'refresh-token-1',
                expires_in: 86400,
                refresh_expires_in: 31_536_000,
                scope: 'user.info.basic,video.publish,video.upload',
                open_id: 'open-id-1',
                token_type: 'Bearer',
            })
        )
        const result = await exchangeTikTokCode({
            clientKey: 'client-key-1',
            clientSecret: 'client-secret-1',
            code: 'auth-code-1',
            redirectUri: 'https://postdot.example.test/api/oauth/tiktok/callback',
            codeVerifier: 'verifier-1',
            fetcher,
        })
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.value.accessToken).toBe('access-token-1')
            expect(result.value.refreshToken).toBe('refresh-token-1')
            expect(result.value.expiresInSeconds).toBe(86400)
            expect(result.value.openId).toBe('open-id-1')
            expect(hasTikTokPublishingScopes(result.value.scopes)).toBe(true)
        }
        expect(calls).toHaveLength(1)
        const body = calls[0]!.init.body as URLSearchParams
        expect(body.get('grant_type')).toBe('authorization_code')
        expect(body.get('client_key')).toBe('client-key-1')
        expect(body.get('code')).toBe('auth-code-1')
        expect(body.get('code_verifier')).toBe('verifier-1')
        expect(calls[0]!.url.pathname).toBe('/v2/oauth/token/')
    })

    test('classifies an invalid grant as unauthorized', async () => {
        const { fetcher } = recordingFetcher(() =>
            Response.json({ error: 'invalid_grant' }, { status: 400 })
        )
        const result = await exchangeTikTokCode({
            clientKey: 'client-key-1',
            clientSecret: 'client-secret-1',
            code: 'auth-code-1',
            redirectUri: 'https://postdot.example.test/callback',
            fetcher,
        })
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.outcome.code).toBe('unauthorized')
    })
})

describe('refreshTikTokToken', () => {
    test('posts the refresh grant', async () => {
        const { fetcher, calls } = recordingFetcher(() =>
            Response.json({
                access_token: 'access-token-2',
                refresh_token: 'refresh-token-2',
                expires_in: 86400,
                token_type: 'Bearer',
            })
        )
        const result = await refreshTikTokToken({
            clientKey: 'client-key-1',
            clientSecret: 'client-secret-1',
            refreshToken: 'refresh-token-1',
            fetcher,
        })
        expect(result.ok).toBe(true)
        const body = calls[0]!.init.body as URLSearchParams
        expect(body.get('grant_type')).toBe('refresh_token')
        expect(body.get('refresh_token')).toBe('refresh-token-1')
    })

    test('rejects invalid input without calling TikTok', async () => {
        let called = false
        const result = await refreshTikTokToken({
            clientKey: 'client-key-1',
            clientSecret: 'client-secret-1',
            refreshToken: 'has space',
            fetcher: async () => {
                called = true
                return Response.json({})
            },
        })
        expect(result.ok).toBe(false)
        expect(called).toBe(false)
    })
})

describe('readTikTokProfile', () => {
    test('reads the creator identity', async () => {
        const { fetcher, calls } = recordingFetcher(() =>
            Response.json({
                data: {
                    open_id: 'open-id-1',
                    union_id: 'union-1',
                    avatar_url: 'https://cdn.example.test/avatar.png',
                    display_name: 'Postdot Team',
                    username: 'postdot',
                },
                error: { code: 'ok', message: '' },
            })
        )
        const result = await readTikTokProfile({ accessToken: 'access-token-1', fetcher })
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.value.openId).toBe('open-id-1')
            expect(result.value.username).toBe('postdot')
            expect(result.value.displayName).toBe('Postdot Team')
        }
        expect(calls[0]!.url.pathname).toBe('/v2/user/info/')
        expect(calls[0]!.url.searchParams.get('fields')).toContain('open_id')
        expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe(
            'Bearer access-token-1'
        )
    })

    test('classifies an invalid token as unauthorized', async () => {
        const { fetcher } = recordingFetcher(() =>
            Response.json(
                { data: {}, error: { code: 'access_token_invalid', message: 'invalid' } },
                { status: 401 }
            )
        )
        const result = await readTikTokProfile({ accessToken: 'bad-token', fetcher })
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.outcome.code).toBe('unauthorized')
    })
})

describe('client credential session', () => {
    test('round trips through serialization', () => {
        const serialized = serializeTikTokClientCredentials({
            clientKey: 'client-key-1',
            clientSecret: 'client-secret-1',
        })
        expect(parseTikTokClientCredentials(serialized)).toEqual({
            clientKey: 'client-key-1',
            clientSecret: 'client-secret-1',
        })
        expect(parseTikTokClientCredentials('not json')).toBeNull()
        expect(parseTikTokClientCredentials(null)).toBeNull()
    })
})
