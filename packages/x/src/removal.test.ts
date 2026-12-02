import { describe, expect, it } from 'bun:test'

import type { XFetcher } from './contract'
import { deleteXTweet } from './removal'

describe('deleteXTweet', () => {
    it('deletes a post with DELETE /2/tweets/:id and bearer auth', async () => {
        const requests: { url: string; method?: string; auth?: string }[] = []
        const fetcher: XFetcher = async (input, init) => {
            const headers = new Headers(init?.headers)
            requests.push({
                url: String(input),
                method: init?.method,
                auth: headers.get('authorization') ?? undefined,
            })
            return new Response(JSON.stringify({ data: { deleted: true } }), { status: 200 })
        }

        const outcome = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: '189000123456',
            fetcher,
        })

        expect(outcome).toEqual({ type: 'removed' })
        expect(requests).toEqual([
            {
                url: 'https://api.x.com/2/tweets/189000123456',
                method: 'DELETE',
                auth: 'Bearer x-secret-token',
            },
        ])
    })

    it('treats 404 as an idempotent removal', async () => {
        const outcome = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: '189000123456',
            fetcher: async () =>
                new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 }),
        })

        expect(outcome).toEqual({ type: 'removed', alreadyGone: true })
    })

    it('classifies 401 and 403 as permanent auth failures without leaking tokens', async () => {
        const unauthorized = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: '189000123456',
            fetcher: async () =>
                new Response(JSON.stringify({ detail: 'Unauthorized x-secret-token' }), {
                    status: 401,
                }),
        })
        expect(unauthorized).toEqual({
            type: 'permanent_failure',
            code: 'authentication_required',
            errorMessage: 'Unauthorized [redacted]',
        })

        const forbidden = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: '189000123456',
            fetcher: async () =>
                new Response(JSON.stringify({ detail: 'Not allowed' }), { status: 403 }),
        })
        expect(forbidden).toEqual({
            type: 'permanent_failure',
            code: 'forbidden',
            errorMessage: 'Not allowed',
        })
    })

    it('classifies timeouts and unconfirmed responses as ambiguous', async () => {
        const timedOut = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: '189000123456',
            timeoutMs: 15,
            fetcher: (_input, init) =>
                new Promise((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
                    })
                }),
        })
        expect(timedOut.type).toBe('ambiguous')
        if (timedOut.type === 'ambiguous') expect(timedOut.code).toBe('provider_timeout')

        const unconfirmed = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: '189000123456',
            fetcher: async () =>
                new Response(JSON.stringify({ data: { deleted: false } }), { status: 200 }),
        })
        expect(unconfirmed.type).toBe('ambiguous')
        if (unconfirmed.type === 'ambiguous') expect(unconfirmed.code).toBe('unexpected_response')
    })

    it('rejects malformed tweet identifiers before making any HTTP call', async () => {
        let called = false
        const outcome = await deleteXTweet({
            accessToken: 'x-secret-token',
            tweetId: 'not-numeric',
            fetcher: async () => {
                called = true
                return new Response(null, { status: 200 })
            },
        })

        expect(called).toBe(false)
        expect(outcome).toEqual({
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The X post identifier is invalid',
        })
    })
})
