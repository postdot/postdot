import { describe, expect, it } from 'bun:test'

import {
    ThreadsOAuthError,
    buildThreadsAuthorizeUrl,
    exchangeThreadsAuthorizationCode,
    exchangeThreadsLongLivedToken,
    refreshThreadsAccessToken,
    type ThreadsFetcher,
} from './index'

const CLIENT_ID = '1234567890'
const CLIENT_SECRET = 'threads-client-secret'
const REDIRECT_URI = 'https://postdot.example.com/oauth/threads/callback'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: ThreadsFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

describe('Threads authorize URL', () => {
    it('builds the documented authorize address with publishing scopes', () => {
        const url = new URL(
            buildThreadsAuthorizeUrl({ clientId: CLIENT_ID, redirectUri: REDIRECT_URI })
        )
        expect(url.origin + url.pathname).toBe('https://threads.net/oauth/authorize')
        expect(url.searchParams.get('client_id')).toBe(CLIENT_ID)
        expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
        expect(url.searchParams.get('scope')).toBe('threads_basic,threads_content_publish')
        expect(url.searchParams.get('response_type')).toBe('code')
    })

    it('rejects invalid client ids and redirect addresses', () => {
        expect(() =>
            buildThreadsAuthorizeUrl({ clientId: 'abc', redirectUri: REDIRECT_URI })
        ).toThrow(ThreadsOAuthError)
        expect(() =>
            buildThreadsAuthorizeUrl({
                clientId: CLIENT_ID,
                redirectUri: 'http://postdot.example.com/callback',
            })
        ).toThrow(ThreadsOAuthError)
    })
})

describe('Threads code exchange', () => {
    it('posts the code and reads the token and user id', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ access_token: 'short-lived-token', user_id: '17841400008460056' }),
        ])
        const result = await exchangeThreadsAuthorizationCode(
            {
                clientId: CLIENT_ID,
                clientSecret: CLIENT_SECRET,
                redirectUri: REDIRECT_URI,
                code: 'auth-code-1',
            },
            { fetcher }
        )
        expect(result).toEqual({
            accessToken: 'short-lived-token',
            userId: '17841400008460056',
        })
        expect(calls[0]!.url).toBe('https://graph.threads.net/oauth/access_token')
        const body = new URLSearchParams(String(calls[0]!.init?.body ?? ''))
        expect(body.get('grant_type')).toBe('authorization_code')
        expect(body.get('client_secret')).toBe(CLIENT_SECRET)
        expect(body.get('code')).toBe('auth-code-1')
        expect(calls[0]!.url).not.toContain(CLIENT_SECRET)
    })

    it('fails cleanly on a provider error', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ error: { message: 'Invalid code', code: 100 } }, { status: 400 }),
        ])
        await expect(
            exchangeThreadsAuthorizationCode(
                {
                    clientId: CLIENT_ID,
                    clientSecret: CLIENT_SECRET,
                    redirectUri: REDIRECT_URI,
                    code: 'bad-code',
                },
                { fetcher }
            )
        ).rejects.toMatchObject({ code: 'exchange_failed' })
    })
})

describe('Threads long-lived exchange and refresh', () => {
    it('exchanges a short-lived token for a 60-day token', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                access_token: 'long-lived-token',
                token_type: 'bearer',
                expires_in: 5_184_000,
            }),
        ])
        const result = await exchangeThreadsLongLivedToken(
            { clientSecret: CLIENT_SECRET, accessToken: 'short-lived-token' },
            { fetcher, now: () => 1_000_000 }
        )
        expect(result).toEqual({
            accessToken: 'long-lived-token',
            tokenType: 'bearer',
            expiresInSeconds: 5_184_000,
            expiresAt: 1_000_000 + 5_184_000_000,
        })
        expect(calls[0]!.url).toBe(
            'https://graph.threads.net/access_token?grant_type=th_exchange_token' +
                `&client_secret=${CLIENT_SECRET}&access_token=short-lived-token`
        )
    })

    it('refreshes a long-lived token with th_refresh_token', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                access_token: 'refreshed-token',
                token_type: 'bearer',
                expires_in: 5_184_000,
            }),
        ])
        const result = await refreshThreadsAccessToken(
            { accessToken: 'long-lived-token' },
            { fetcher, now: () => 2_000_000 }
        )
        expect(result.accessToken).toBe('refreshed-token')
        expect(result.expiresAt).toBe(2_000_000 + 5_184_000_000)
        expect(calls[0]!.url).toBe(
            'https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token' +
                '&access_token=long-lived-token'
        )
        expect(calls[0]!.url).not.toContain(CLIENT_SECRET)
    })

    it('maps expired-token code 190 to unauthorized on refresh', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ error: { message: 'Expired', code: 190 } }, { status: 400 }),
        ])
        await expect(
            refreshThreadsAccessToken({ accessToken: 'token' }, { fetcher })
        ).rejects.toMatchObject({ code: 'unauthorized' })
    })

    it('rejects a token response without a credible lifetime', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ access_token: 'token', token_type: 'bearer' }),
        ])
        await expect(
            refreshThreadsAccessToken({ accessToken: 'token' }, { fetcher })
        ).rejects.toMatchObject({ code: 'token_invalid' })
    })
})
