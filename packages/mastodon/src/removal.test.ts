import { describe, expect, it } from 'bun:test'

import type { MastodonFetcher } from './contract'
import { deleteMastodonStatus } from './removal'

describe('deleteMastodonStatus', () => {
    it('deletes a status with DELETE /api/v1/statuses/:id and bearer auth', async () => {
        const requests: { url: string; method?: string; auth?: string }[] = []
        const fetcher: MastodonFetcher = async (input, init) => {
            const headers = new Headers(init?.headers)
            requests.push({
                url: String(input),
                method: init?.method,
                auth: headers.get('authorization') ?? undefined,
            })
            return new Response(JSON.stringify({ id: '123456' }), { status: 200 })
        }

        const outcome = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '123456',
            fetcher,
        })

        expect(outcome).toEqual({ type: 'removed' })
        expect(requests).toEqual([
            {
                url: 'https://mastodon.example/api/v1/statuses/123456',
                method: 'DELETE',
                auth: 'Bearer secret-token',
            },
        ])
    })

    it('treats 404 as an idempotent removal', async () => {
        const outcome = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '123456',
            fetcher: async () =>
                new Response(JSON.stringify({ error: 'Record not found' }), { status: 404 }),
        })

        expect(outcome).toEqual({ type: 'removed', alreadyGone: true })
    })

    it('classifies 401 and 403 as permanent auth failures without leaking tokens', async () => {
        const unauthorized = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '123456',
            fetcher: async () =>
                new Response(JSON.stringify({ error: 'Invalid token secret-token' }), {
                    status: 401,
                }),
        })
        expect(unauthorized).toEqual({
            type: 'permanent_failure',
            code: 'authentication_required',
            errorMessage: 'Invalid token [redacted]',
        })

        const forbidden = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '123456',
            fetcher: async () =>
                new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
        })
        expect(forbidden).toEqual({
            type: 'permanent_failure',
            code: 'forbidden',
            errorMessage: 'Forbidden',
        })
    })

    it('classifies timeouts and 5xx responses as ambiguous', async () => {
        const timedOut = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '123456',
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

        const serverError = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '123456',
            fetcher: async () => new Response('upstream error', { status: 502 }),
        })
        expect(serverError.type).toBe('ambiguous')
        if (serverError.type === 'ambiguous') expect(serverError.code).toBe('provider_failure')
    })

    it('rejects malformed status identifiers before making any HTTP call', async () => {
        let called = false
        const outcome = await deleteMastodonStatus({
            baseUrl: 'https://mastodon.example',
            accessToken: 'secret-token',
            statusId: '../other',
            fetcher: async () => {
                called = true
                return new Response(null, { status: 200 })
            },
        })

        expect(called).toBe(false)
        expect(outcome).toEqual({
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The Mastodon status identifier is invalid',
        })
    })
})
