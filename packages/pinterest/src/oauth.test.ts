import { describe, expect, it } from 'bun:test'

import type { PinterestFetcher } from './contract'
import {
    buildPinterestAuthorizeUrl,
    exchangePinterestCode,
    pinterestPublishingScopes,
    refreshPinterestToken,
} from './oauth'

const CLIENT_ID = 'client-id-value'
const CLIENT_SECRET = 'client-secret-value'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(response: Response) {
    const calls: RecordedCall[] = []
    const fetcher: PinterestFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        return response
    }
    return { calls, fetcher }
}

describe('Pinterest OAuth authorize URL', () => {
    it('builds the code-flow URL with the publishing scopes', () => {
        const url = new URL(
            buildPinterestAuthorizeUrl({
                clientId: CLIENT_ID,
                redirectUri: 'https://postdot.example/oauth/callback',
                state: 'state-123',
            })
        )

        expect(url.origin + url.pathname).toBe('https://www.pinterest.com/oauth/')
        expect(url.searchParams.get('response_type')).toBe('code')
        expect(url.searchParams.get('client_id')).toBe(CLIENT_ID)
        expect(url.searchParams.get('redirect_uri')).toBe('https://postdot.example/oauth/callback')
        expect(url.searchParams.get('state')).toBe('state-123')
        expect(url.searchParams.get('scope')).toBe(pinterestPublishingScopes.join(','))
    })

    it('honors caller-provided scopes', () => {
        const url = new URL(
            buildPinterestAuthorizeUrl({
                clientId: CLIENT_ID,
                redirectUri: 'https://postdot.example/cb',
                state: 's',
                scopes: ['pins:write'],
            })
        )
        expect(url.searchParams.get('scope')).toBe('pins:write')
    })
})

describe('Pinterest OAuth token exchange', () => {
    it('exchanges a code with Basic client authentication', async () => {
        const { calls, fetcher } = recordingFetcher(
            Response.json({
                access_token: 'access-token-value',
                refresh_token: 'refresh-token-value',
                expires_in: 2_592_000,
                token_type: 'bearer',
                scope: 'boards:read pins:write',
            })
        )

        const result = await exchangePinterestCode({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            code: 'code-value',
            redirectUri: 'https://postdot.example/oauth/callback',
            fetcher,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accessToken: 'access-token-value',
                refreshToken: 'refresh-token-value',
                expiresInSeconds: 2_592_000,
                tokenType: 'bearer',
                scopes: ['boards:read', 'pins:write'],
            },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe('https://api.pinterest.com/v5/oauth/token')
        expect(headerOf(calls[0]!, 'authorization')).toBe(
            `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`
        )
        const form = new URLSearchParams(String(calls[0]!.init?.body ?? ''))
        expect(form.get('grant_type')).toBe('authorization_code')
        expect(form.get('code')).toBe('code-value')
        expect(form.get('redirect_uri')).toBe('https://postdot.example/oauth/callback')
        expect(String(calls[0]!.init?.body ?? '')).not.toContain(CLIENT_SECRET)
    })

    it('refreshes a token with the refresh grant', async () => {
        const { calls, fetcher } = recordingFetcher(
            Response.json({ access_token: 'fresh-token', token_type: 'bearer' })
        )

        const result = await refreshPinterestToken({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            refreshToken: 'refresh-token-value',
            fetcher,
        })

        expect(result).toMatchObject({
            kind: 'success',
            value: { accessToken: 'fresh-token', refreshToken: null },
        })
        const form = new URLSearchParams(String(calls[0]!.init?.body ?? ''))
        expect(form.get('grant_type')).toBe('refresh_token')
        expect(form.get('refresh_token')).toBe('refresh-token-value')
    })

    it('rejects invalid client credentials without a request', async () => {
        const { calls, fetcher } = recordingFetcher(Response.json({}))
        await expect(
            exchangePinterestCode({
                clientId: 'two words',
                clientSecret: CLIENT_SECRET,
                code: 'code-value',
                redirectUri: 'https://postdot.example/cb',
                fetcher,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_input' },
        })
        expect(calls).toHaveLength(0)
    })

    it('maps a rejected grant to unauthorized without leaking the secret', async () => {
        const { fetcher } = recordingFetcher(
            Response.json({ message: `bad secret ${CLIENT_SECRET}` }, { status: 401 })
        )
        const result = await exchangePinterestCode({
            clientId: CLIENT_ID,
            clientSecret: CLIENT_SECRET,
            code: 'code-value',
            redirectUri: 'https://postdot.example/cb',
            fetcher,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'unauthorized' },
        })
        if (result.kind === 'failure') {
            expect(result.outcome.errorMessage).not.toContain(CLIENT_SECRET)
        }
    })

    it('maps rate limiting and unavailable responses to retryable failures', async () => {
        const limited = recordingFetcher(Response.json({ message: 'slow down' }, { status: 429 }))
        await expect(
            refreshPinterestToken({
                clientId: CLIENT_ID,
                clientSecret: CLIENT_SECRET,
                refreshToken: 'refresh-token-value',
                fetcher: limited.fetcher,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'rate_limited' },
        })

        const unavailable = recordingFetcher(Response.json({}, { status: 503 }))
        await expect(
            refreshPinterestToken({
                clientId: CLIENT_ID,
                clientSecret: CLIENT_SECRET,
                refreshToken: 'refresh-token-value',
                fetcher: unavailable.fetcher,
            })
        ).resolves.toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })
})

function headerOf(call: RecordedCall, name: string): string {
    return new Headers(call.init?.headers).get(name) ?? ''
}
