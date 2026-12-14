import { describe, expect, it } from 'bun:test'

import type { RedditFetcher } from './contract'
import { buildRedditAuthorizeUrl, exchangeRedditCode, refreshRedditToken } from './oauth'

const CLIENT_ID = 'client-id-123'
const CLIENT_SECRET = 'client-secret-456'
const REDIRECT_URI = 'https://postdot.example.test/api/oauth/reddit/callback'
const OAUTH_BASE = 'https://oauth.example.test'

function recordingFetcher(responses: readonly Response[]) {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetcher: RedditFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

describe('buildRedditAuthorizeUrl', () => {
    it('builds the authorize URL with identity and submit scopes by default', () => {
        const url = new URL(
            buildRedditAuthorizeUrl({
                clientId: CLIENT_ID,
                redirectUri: REDIRECT_URI,
                state: 'state-abc',
            })
        )
        expect(`${url.origin}${url.pathname}`).toBe('https://www.reddit.com/api/v1/authorize')
        expect(url.searchParams.get('client_id')).toBe(CLIENT_ID)
        expect(url.searchParams.get('response_type')).toBe('code')
        expect(url.searchParams.get('state')).toBe('state-abc')
        expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
        expect(url.searchParams.get('duration')).toBe('permanent')
        expect(url.searchParams.get('scope')).toBe('identity submit')
    })

    it('honours custom scopes and a temporary duration', () => {
        const url = new URL(
            buildRedditAuthorizeUrl({
                clientId: CLIENT_ID,
                redirectUri: REDIRECT_URI,
                state: 'state-abc',
                scopes: ['identity', 'submit', 'read'],
                duration: 'temporary',
            })
        )
        expect(url.searchParams.get('duration')).toBe('temporary')
        expect(url.searchParams.get('scope')).toBe('identity submit read')
    })

    it('rejects invalid client, state, redirect and scope values', () => {
        const base = { clientId: CLIENT_ID, redirectUri: REDIRECT_URI, state: 'state-abc' }
        expect(() => buildRedditAuthorizeUrl({ ...base, clientId: 'has space' })).toThrow(TypeError)
        expect(() => buildRedditAuthorizeUrl({ ...base, clientId: '' })).toThrow(TypeError)
        expect(() => buildRedditAuthorizeUrl({ ...base, state: '' })).toThrow(TypeError)
        expect(() =>
            buildRedditAuthorizeUrl({ ...base, redirectUri: 'http://postdot.example.test/cb' })
        ).toThrow(TypeError)
        expect(() => buildRedditAuthorizeUrl({ ...base, scopes: ['BAD SCOPE'] })).toThrow(TypeError)
    })
})

describe('exchangeRedditCode', () => {
    it('exchanges the code with Basic auth and returns the token set', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                access_token: 'access-1',
                refresh_token: 'refresh-1',
                expires_in: 3600,
                scope: 'identity submit',
                token_type: 'bearer',
            }),
        ])

        const result = await exchangeRedditCode({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            code: 'code-xyz',
            redirectUri: REDIRECT_URI,
            fetcher,
            oauthBaseUrl: OAUTH_BASE,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accessToken: 'access-1',
                refreshToken: 'refresh-1',
                expiresInSeconds: 3600,
                scope: 'identity submit',
                tokenType: 'bearer',
            },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${OAUTH_BASE}/api/v1/access_token`)
        expect(calls[0]!.init?.method).toBe('POST')
        const headers = new Headers(calls[0]!.init?.headers)
        expect(headers.get('authorization')).toBe(
            `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`
        )
        expect(headers.get('user-agent')).toContain('postdot/')
        const body = new URLSearchParams(String(calls[0]!.init?.body))
        expect(body.get('grant_type')).toBe('authorization_code')
        expect(body.get('code')).toBe('code-xyz')
        expect(body.get('redirect_uri')).toBe(REDIRECT_URI)
        expect(JSON.stringify(result)).not.toContain(CLIENT_SECRET)
    })

    it('maps invalid_grant and 401 to authentication_required without leaking secrets', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ error: 'invalid_grant' }, { status: 401 }),
        ])
        const result = await exchangeRedditCode({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            code: 'bad-code',
            redirectUri: REDIRECT_URI,
            fetcher,
            oauthBaseUrl: OAUTH_BASE,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome.type).toBe('permanent_failure')
            expect(result.outcome.code).toBe('authentication_required')
            expect(result.outcome.errorMessage).not.toContain(CLIENT_SECRET)
            expect(result.outcome.errorMessage).not.toContain('bad-code')
        }
    })

    it('rejects blank codes before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const result = await exchangeRedditCode({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            code: '  ',
            redirectUri: REDIRECT_URI,
            fetcher,
            oauthBaseUrl: OAUTH_BASE,
        })
        expect(result.kind).toBe('failure')
        expect(calls).toHaveLength(0)
    })
})

describe('refreshRedditToken', () => {
    it('refreshes with the refresh_token grant and keeps a missing refresh token null', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ access_token: 'access-2', expires_in: 3600, token_type: 'bearer' }),
        ])
        const result = await refreshRedditToken({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            refreshToken: 'refresh-1',
            fetcher,
            oauthBaseUrl: OAUTH_BASE,
        })
        expect(result).toEqual({
            kind: 'success',
            value: {
                accessToken: 'access-2',
                refreshToken: null,
                expiresInSeconds: 3600,
                scope: null,
                tokenType: 'bearer',
            },
        })
        const body = new URLSearchParams(String(calls[0]!.init?.body))
        expect(body.get('grant_type')).toBe('refresh_token')
        expect(body.get('refresh_token')).toBe('refresh-1')
    })

    it('maps 429 to rate_limited and 5xx to a retryable provider failure', async () => {
        const rateLimited = recordingFetcher([
            Response.json({ error: 'too_many_requests' }, { status: 429 }),
        ])
        const first = await refreshRedditToken({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            refreshToken: 'refresh-1',
            fetcher: rateLimited.fetcher,
            oauthBaseUrl: OAUTH_BASE,
        })
        expect(first.kind).toBe('failure')
        if (first.kind === 'failure') {
            expect(first.outcome.type).toBe('retryable_failure')
            expect(first.outcome.code).toBe('rate_limited')
        }

        const unavailable = recordingFetcher([new Response('oops', { status: 503 })])
        const second = await refreshRedditToken({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            refreshToken: 'refresh-1',
            fetcher: unavailable.fetcher,
            oauthBaseUrl: OAUTH_BASE,
        })
        expect(second.kind).toBe('failure')
        if (second.kind === 'failure') {
            expect(second.outcome.type).toBe('retryable_failure')
            expect(second.outcome.code).toBe('provider_failure')
        }
    })
})
