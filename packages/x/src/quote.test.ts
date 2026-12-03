import { describe, expect, it } from 'bun:test'

import { QuoteTargetError } from '@postdot/core'

import type { XFetcher } from './contract'
import { X_QUOTE_EXECUTION_CONTRACT_REVISION } from './contract'
import { xQuoteChannelProfile } from './profile'
import { xChannelProfileValidationAdapter } from './profile-validation'
import { createXPublisher } from './publisher'
import {
    X_QUOTE_PLAN_REFUSED_MESSAGE,
    X_QUOTE_TARGET_REFUSED_MESSAGE,
    resolveXQuote,
    xQuoteId,
} from './quote'

function fixture(responses: readonly Response[]) {
    const calls: { readonly input: string | URL | Request; readonly init?: RequestInit }[] = []
    const fetcher: XFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[calls.length - 1]
        if (!response) throw new Error('Unexpected X request')
        return response
    }
    return { calls, fetcher }
}

describe('X quote links', () => {
    it('reads the post ID from x.com, twitter.com and the i/web form', async () => {
        expect(xQuoteId('https://x.com/postdot/status/1790000000000000001')).toBe(
            '1790000000000000001'
        )
        expect(xQuoteId('https://twitter.com/postdot/status/42?s=20')).toBe('42')
        expect(xQuoteId('https://mobile.x.com/i/web/status/43/')).toBe('43')
        expect(xQuoteId('https://x.com/postdot/status/44/photo/1')).toBe('44')
        expect(await resolveXQuote('https://x.com/postdot/status/45')).toBe('45')
    })

    it('refuses links that do not name an X post', () => {
        for (const value of [
            'http://x.com/postdot/status/1',
            'https://x.com.evil.example/postdot/status/1',
            'https://x.com/postdot',
            'https://user@x.com/postdot/status/1',
            'https://x.com/postdot/status/12345678901234567890',
            42,
        ])
            expect(() => xQuoteId(value)).toThrow(QuoteTargetError)
    })

    it('reports an invalid link as an authoring issue on the quote profile only', () => {
        expect(xQuoteChannelProfile.execution).toMatchObject({
            revision: X_QUOTE_EXECUTION_CONTRACT_REVISION,
        })
        const issues = xChannelProfileValidationAdapter.validate(xQuoteChannelProfile, {
            text: 'Look at this',
            quoteUrl: 'https://example.com/post',
        })
        expect(issues).toEqual([
            expect.objectContaining({ path: '/quoteUrl', code: 'quote.url_invalid' }),
        ])
        expect(
            xChannelProfileValidationAdapter.validate(xQuoteChannelProfile, {
                text: 'Look at this',
                quoteUrl: 'https://x.com/postdot/status/1',
            })
        ).toEqual([])
    })
})

describe('X quote publication', () => {
    it('sends quote_tweet_id beside the text and media', async () => {
        const { calls, fetcher } = fixture([Response.json({ data: { id: '200' } })])
        const outcome = await createXPublisher({ fetcher }).publishTweet({
            accessToken: 'token',
            text: 'Worth a read',
            mediaIds: ['m1'],
            quoteId: '100',
        })
        expect(outcome).toMatchObject({ type: 'published', externalId: '200' })
        expect(String(calls[0]!.input)).toBe('https://api.x.com/2/tweets')
        expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
            quote_tweet_id: '100',
            text: 'Worth a read',
            media: { media_ids: ['m1'] },
        })
    })

    it('refuses a quote that is also a reply before calling X', async () => {
        const { calls, fetcher } = fixture([])
        const outcome = await createXPublisher({ fetcher }).publishTweet({
            accessToken: 'token',
            text: 'Second',
            replyToId: '100',
            quoteId: '101',
        })
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('explains a refused quote with the platform reason', async () => {
        const { fetcher } = fixture([
            Response.json(
                {
                    detail: 'Quoting this post is not allowed because you have not been mentioned or otherwise engaged by the author.',
                },
                { status: 403 }
            ),
        ])
        const outcome = await createXPublisher({ fetcher }).publishTweet({
            accessToken: 'token',
            text: 'Quote',
            quoteId: '100',
        })
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'forbidden' })
        expect(outcome.type === 'permanent_failure' && outcome.errorMessage).toContain(
            'X refused the quote'
        )
    })
})

describe('X quote plan refusal', () => {
    it('maps the 403 not-authorized-for-resource problem to the target refusal', async () => {
        const { fetcher } = fixture([
            Response.json(
                {
                    detail: 'You can only reply to or quote posts where you are mentioned or are the author.',
                    status: 403,
                    title: 'Authorization Error',
                    type: 'https://api.x.com/2/problems/not-authorized-for-resource',
                },
                { status: 403 }
            ),
        ])
        const outcome = await createXPublisher({ fetcher }).publishTweet({
            accessToken: 'token',
            text: 'Quote',
            quoteId: '100',
        })
        expect(outcome).toEqual({
            type: 'permanent_failure',
            effectOccurred: false,
            code: 'forbidden',
            errorMessage: X_QUOTE_TARGET_REFUSED_MESSAGE,
        })
    })

    it('maps a client-forbidden problem to the plan refusal', async () => {
        const { fetcher } = fixture([
            Response.json(
                {
                    title: 'Client Forbidden',
                    type: 'https://api.x.com/2/problems/client-forbidden',
                },
                { status: 403 }
            ),
        ])
        const outcome = await createXPublisher({ fetcher }).publishTweet({
            accessToken: 'token',
            text: 'Quote',
            quoteId: '100',
        })
        expect(outcome.type === 'permanent_failure' && outcome.errorMessage).toBe(
            X_QUOTE_PLAN_REFUSED_MESSAGE
        )
    })

    it('keeps the plain 403 message for a post that is not a quote', async () => {
        const { fetcher } = fixture([
            Response.json(
                {
                    detail: 'You are not permitted to perform this action.',
                    type: 'https://api.x.com/2/problems/not-authorized-for-resource',
                },
                { status: 403 }
            ),
        ])
        const outcome = await createXPublisher({ fetcher }).publishTweet({
            accessToken: 'token',
            text: 'Plain',
        })
        expect(outcome).toMatchObject({
            type: 'permanent_failure',
            code: 'forbidden',
            errorMessage: 'You are not permitted to perform this action.',
        })
    })
})
