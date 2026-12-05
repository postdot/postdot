import { describe, expect, it } from 'bun:test'

import { QuoteTargetError } from '@postdot/core'

import type { MastodonFetcher } from './contract'
import { MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION } from './contract'
import { mastodonChannelProfileValidationAdapter } from './poll'
import { mastodonQuoteChannelProfile } from './profile'
import { createMastodonPublisher } from './publisher'
import { mastodonSupportsQuotes, parseMastodonQuoteUrl, resolveMastodonQuote } from './quote'

const origin = 'https://social.example'
const quotable = { automatic: ['public'], manual: [], current_user: 'automatic' }

function server(routes: Record<string, (url: URL, init?: RequestInit) => Response>) {
    const calls: { url: string; authorization: string | null }[] = []
    const fetcher = async (input: URL, init?: RequestInit) => {
        calls.push({
            url: `${input.origin}${input.pathname}${input.search}`,
            authorization: new Headers(init?.headers).get('authorization'),
        })
        const route = routes[`${input.origin}${input.pathname}`]
        if (!route) throw new Error(`Unexpected request ${input.href}`)
        return route(input, init)
    }
    return { calls, fetcher }
}

const v7 = () => Response.json({ api_versions: { mastodon: 7 } })

describe('Mastodon quote links', () => {
    it('reads the status ID from local, remote and ActivityPub links', () => {
        expect(parseMastodonQuoteUrl('https://social.example/@alice/1100').id).toBe('1100')
        expect(
            parseMastodonQuoteUrl('https://social.example/@bob@other.example/1101?ref=x').url.href
        ).toBe('https://social.example/@bob@other.example/1101')
        expect(parseMastodonQuoteUrl('https://other.example/users/bob/statuses/1102').id).toBe(
            '1102'
        )
        for (const value of [
            'https://social.example/@alice',
            'http://social.example/@alice/1',
            'https://social.example:8443/@alice/1',
        ])
            expect(() => parseMastodonQuoteUrl(value)).toThrow(QuoteTargetError)
    })
})

describe('Mastodon quote support', () => {
    it('follows the API version the server advertises', async () => {
        expect(
            await mastodonSupportsQuotes(
                origin,
                server({ [`${origin}/api/v2/instance`]: v7 }).fetcher
            )
        ).toBe(true)
        expect(
            await mastodonSupportsQuotes(
                origin,
                server({
                    [`${origin}/api/v2/instance`]: () =>
                        Response.json({ version: '4.4.3', api_versions: { mastodon: 6 } }),
                }).fetcher
            )
        ).toBe(false)
        expect(
            await mastodonSupportsQuotes(
                origin,
                server({ [`${origin}/api/v2/instance`]: () => Response.json({ version: '4.2.0' }) })
                    .fetcher
            )
        ).toBe(false)
    })
})

describe('Mastodon quote resolution', () => {
    it('reads a post on the connected server as the connected account', async () => {
        const { calls, fetcher } = server({
            [`${origin}/api/v2/instance`]: v7,
            [`${origin}/api/v1/statuses/1100`]: () =>
                Response.json({ id: '1100', visibility: 'public', quote_approval: quotable }),
        })
        expect(
            await resolveMastodonQuote(`${origin}/@alice/1100`, {
                origin,
                accessToken: 'secret',
                fetcher,
            })
        ).toBe('1100')
        expect(calls.map(call => call.authorization)).toEqual([null, 'Bearer secret'])
    })

    it('looks up a post from another server through search with the account token', async () => {
        const remote = 'https://other.example/@bob/9'
        const { calls, fetcher } = server({
            [`${origin}/api/v2/instance`]: v7,
            [`${origin}/api/v2/search`]: () =>
                Response.json({
                    statuses: [{ id: '2200', url: remote, quote_approval: quotable }],
                }),
        })
        expect(await resolveMastodonQuote(remote, { origin, accessToken: 'secret', fetcher })).toBe(
            '2200'
        )
        expect(calls[1]).toEqual({
            url: `${origin}/api/v2/search?q=${encodeURIComponent(remote)}&type=statuses&resolve=true&limit=1`,
            authorization: 'Bearer secret',
        })
    })

    it('asks for the local link when the connection cannot search', async () => {
        const { fetcher } = server({
            [`${origin}/api/v2/instance`]: v7,
            [`${origin}/api/v2/search`]: () => Response.json({}, { status: 403 }),
        })
        await expect(
            resolveMastodonQuote('https://other.example/@bob/9', {
                origin,
                accessToken: 'secret',
                fetcher,
            })
        ).rejects.toThrow('on your own Mastodon server')
    })

    it('refuses servers before 4.5 and posts closed to quotes', async () => {
        await expect(
            resolveMastodonQuote(`${origin}/@alice/1100`, {
                origin,
                accessToken: 'secret',
                fetcher: server({
                    [`${origin}/api/v2/instance`]: () =>
                        Response.json({ api_versions: { mastodon: 6 } }),
                }).fetcher,
            })
        ).rejects.toThrow('version 4.5 or later')
        const closed = (approval: object) =>
            resolveMastodonQuote(`${origin}/@alice/1100`, {
                origin,
                accessToken: 'secret',
                accountId: '42',
                fetcher: server({
                    [`${origin}/api/v2/instance`]: v7,
                    [`${origin}/api/v1/statuses/1100`]: () =>
                        Response.json({
                            id: '1100',
                            account: { id: '7' },
                            quote_approval: approval,
                        }),
                }).fetcher,
            })
        await expect(closed({ automatic: [], manual: [], current_user: 'denied' })).rejects.toThrow(
            'does not allow quotes'
        )
        await expect(closed({ automatic: [], manual: [] })).rejects.toThrow('does not allow quotes')
        await expect(
            closed({ automatic: ['followers'], manual: [], current_user: 'unknown' })
        ).resolves.toBe('1100')
    })

    it('lets the connected account quote its own posts', async () => {
        expect(
            await resolveMastodonQuote(`${origin}/@owner/1100`, {
                origin,
                accessToken: 'secret',
                accountId: '42',
                fetcher: server({
                    [`${origin}/api/v2/instance`]: v7,
                    [`${origin}/api/v1/statuses/1100`]: () =>
                        Response.json({
                            id: '1100',
                            account: { id: '42' },
                            quote_approval: { automatic: [], manual: [], current_user: 'denied' },
                        }),
                }).fetcher,
            })
        ).toBe('1100')
    })
})

function recorder(response: Response) {
    const calls: { input: string | URL | Request; init?: RequestInit }[] = []
    const fetcher: MastodonFetcher = async (input, init) => {
        calls.push({ input, init })
        return response
    }
    return { calls, fetcher }
}

describe('Mastodon quote publication', () => {
    it('sends quoted_status_id and the chosen quote policy', async () => {
        const { calls, fetcher } = recorder(
            Response.json({ id: '3300', url: `${origin}/@owner/3300` })
        )
        const outcome = await createMastodonPublisher({ baseUrl: origin, fetcher }).publishStatus({
            accessToken: 'token',
            idempotencyKey: 'execution:1',
            text: 'Quoting',
            mediaIds: [],
            quoteId: '1100',
            quoteApprovalPolicy: 'followers',
        })
        expect(outcome).toMatchObject({ type: 'published', externalId: '3300' })
        const form = new URLSearchParams(String(calls[0]!.init!.body))
        expect(form.get('quoted_status_id')).toBe('1100')
        expect(form.get('quote_approval_policy')).toBe('followers')
    })

    it('refuses a quote that is also a thread reply', async () => {
        const { calls, fetcher } = recorder(Response.json({}))
        const outcome = await createMastodonPublisher({ baseUrl: origin, fetcher }).publishStatus({
            accessToken: 'token',
            idempotencyKey: 'execution:1',
            text: 'Second',
            mediaIds: [],
            visibility: 'public',
            quoteId: '1100',
            threadReply: { parentId: '1', accountId: '42' },
        })
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('explains a quote the author policy refuses', async () => {
        const { fetcher } = recorder(
            Response.json(
                { error: 'Validation failed: Quoted status is not quotable' },
                { status: 422 }
            )
        )
        const outcome = await createMastodonPublisher({ baseUrl: origin, fetcher }).publishStatus({
            accessToken: 'token',
            idempotencyKey: 'execution:1',
            text: 'Quote',
            mediaIds: [],
            quoteId: '1100',
        })
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
        expect(outcome.type === 'permanent_failure' && outcome.errorMessage).toContain(
            'Mastodon refused the quote'
        )
    })
})

describe('Mastodon quote authoring', () => {
    it('adds the quote and its approval policy on a new execution revision', () => {
        expect(mastodonQuoteChannelProfile.execution).toMatchObject({
            revision: MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION,
        })
        expect(
            Object.keys(
                (mastodonQuoteChannelProfile.contentSchema as { properties: object }).properties
            )
        ).toEqual(expect.arrayContaining(['quoteUrl', 'quoteApprovalPolicy', 'thread']))
    })

    it('reports invalid links and attachments or polls beside a quote', () => {
        const validate = (content: Record<string, unknown>) =>
            mastodonChannelProfileValidationAdapter
                .validate(mastodonQuoteChannelProfile, { text: 'Hi', ...content })
                .map(issue => issue.code)
        expect(validate({ quoteUrl: 'https://social.example/about' })).toEqual([
            'quote.url_invalid',
        ])
        expect(validate({ quoteUrl: `${origin}/@alice/1`, media: [{ assetId: 'a' }] })).toEqual([
            'quote.combination',
        ])
        expect(
            validate({
                quoteUrl: `${origin}/@alice/1`,
                poll: { options: ['a', 'b'], expiresIn: 300 },
            })
        ).toEqual(['quote.combination'])
        expect(validate({ quoteUrl: `${origin}/@alice/1`, visibility: 'direct' })).toEqual([
            'quote.combination',
        ])
        expect(validate({ quoteUrl: `${origin}/@alice/1` })).toEqual([])
    })
})
