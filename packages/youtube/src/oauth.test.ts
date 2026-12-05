import { describe, expect, test } from 'bun:test'

import {
    exchangeYouTubeAuthorization,
    refreshYouTubeAuthorization,
    startYouTubeAuthorization,
    youtubePublishingScopes,
} from './oauth'

const credentials = { clientId: 'client', clientSecret: 'test-secret' }
const callbackUri = 'https://postdot.example.com/youtube/callback'
const channel = { id: 'UCabcdefghijklmnopqrstuv', title: 'Release notes' }
const token = {
    access_token: 'test-token',
    token_type: 'Bearer',
    expires_in: 3600,
    scope: youtubePublishingScopes.join(' '),
}

async function begin() {
    const authorization = await startYouTubeAuthorization({ ...credentials, callbackUri })
    if (!authorization.codeVerifier) throw new Error('Missing PKCE verifier')
    return {
        authorization,
        input: {
            ...credentials,
            callbackUri,
            callbackParameters: new URLSearchParams({ code: 'code', state: authorization.state }),
            codeVerifier: authorization.codeVerifier,
            expectedState: authorization.state,
        },
    }
}

describe('YouTube publisher authorization', () => {
    test('requests offline consent with PKCE and resolves the authorized channel', async () => {
        const { authorization, input } = await begin()
        const parameters = authorization.url.searchParams
        expect(parameters.get('code_challenge_method')).toBe('S256')
        expect(parameters.get('redirect_uri')).toBe(callbackUri)
        expect(parameters.get('access_type')).toBe('offline')
        expect(parameters.get('scope')?.split(' ').sort()).toEqual(
            [...youtubePublishingScopes].sort()
        )

        const result = await exchangeYouTubeAuthorization({
            ...input,
            fetcher: async (url, init) => {
                if (String(url) === 'https://oauth2.googleapis.com/token') {
                    const body = new URLSearchParams(String(init?.body))
                    expect(body.get('code_verifier')).toBe(input.codeVerifier)
                    expect(body.get('redirect_uri')).toBe(callbackUri)
                    return Response.json({ ...token, refresh_token: 'test-refresh' })
                }
                const endpoint = new URL(String(url))
                expect(endpoint.pathname).toBe('/youtube/v3/channels')
                expect(endpoint.searchParams.get('mine')).toBe('true')
                expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-token')
                return Response.json({
                    items: [{ id: channel.id, snippet: { title: channel.title } }],
                })
            },
        })
        expect(result).toMatchObject({
            kind: 'connected',
            channel,
            tokens: { refreshToken: 'test-refresh' },
        })
    })

    test('rejects mismatched callback state before exchanging the code', async () => {
        const { input } = await begin()
        let calls = 0
        expect(
            await exchangeYouTubeAuthorization({
                ...input,
                callbackParameters: new URLSearchParams({ code: 'code', state: 'wrong-state' }),
                fetcher: async () => {
                    calls++
                    return Response.json({})
                },
            })
        ).toEqual({ kind: 'invalid-callback' })
        expect(calls).toBe(0)
    })

    test('distinguishes refusal from a mismatched callback and does not exchange a code', async () => {
        const { input } = await begin()
        const result = await exchangeYouTubeAuthorization({
            ...input,
            callbackParameters: new URLSearchParams({
                error: 'access_denied',
                state: input.expectedState,
            }),
            fetcher: async () => {
                throw new Error('Unexpected token request')
            },
        })
        expect(result).toEqual({ kind: 'access-denied' })
    })

    test('accepts a token response that omits an unchanged scope', async () => {
        const { input } = await begin()
        const result = await exchangeYouTubeAuthorization({
            ...input,
            fetcher: async url =>
                String(url) === 'https://oauth2.googleapis.com/token'
                    ? Response.json({ ...token, scope: undefined, refresh_token: 'test-refresh' })
                    : Response.json({
                          items: [{ id: channel.id, snippet: { title: channel.title } }],
                      }),
        })
        expect(result).toMatchObject({ kind: 'connected', channel })
    })

    test('rejects a partial grant before looking up the channel', async () => {
        const { input } = await begin()
        let calls = 0
        expect(
            await exchangeYouTubeAuthorization({
                ...input,
                fetcher: async () => {
                    calls++
                    return Response.json({
                        ...token,
                        scope: youtubePublishingScopes[1],
                        refresh_token: 'test-refresh',
                    })
                },
            })
        ).toEqual({ kind: 'insufficient-scopes' })
        expect(calls).toBe(1)
    })

    test('rejects an ambiguous channel instead of selecting the first result', async () => {
        const { input } = await begin()
        expect(
            await exchangeYouTubeAuthorization({
                ...input,
                fetcher: async url =>
                    String(url) === 'https://oauth2.googleapis.com/token'
                        ? Response.json({ ...token, refresh_token: 'test-refresh' })
                        : Response.json({
                              items: [{ id: channel.id, snippet: { title: channel.title } }],
                              nextPageToken: 'next-channel',
                          }),
            })
        ).toEqual({ kind: 'channel-ambiguous' })
    })

    test('preserves the refresh token when Google does not rotate it', async () => {
        const result = await refreshYouTubeAuthorization({
            ...credentials,
            refreshToken: 'original-refresh',
            fetcher: async (_url, init) => {
                const body = new URLSearchParams(String(init?.body))
                expect(body.get('refresh_token')).toBe('original-refresh')
                expect(body.get('grant_type')).toBe('refresh_token')
                return Response.json({ ...token, scope: undefined })
            },
        })
        expect(result).toMatchObject({
            kind: 'refreshed',
            tokens: { accessToken: token.access_token, refreshToken: 'original-refresh' },
        })
    })

    test('distinguishes an invalid refresh grant from provider unavailability', async () => {
        const input = { ...credentials, refreshToken: 'test-refresh' }
        expect(
            await refreshYouTubeAuthorization({
                ...input,
                fetcher: async () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
            })
        ).toEqual({ kind: 'reconnect-required' })
        expect(
            await refreshYouTubeAuthorization({
                ...input,
                fetcher: async () => new Response(null, { status: 503 }),
            })
        ).toEqual({ kind: 'unavailable' })
    })
})
