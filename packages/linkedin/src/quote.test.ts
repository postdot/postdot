import { describe, expect, it } from 'bun:test'

import { QuoteTargetError } from '@postdot/core'

import {
    LINKEDIN_QUOTE_EXECUTION_CONTRACT_REVISION,
    linkedinChannelProfile,
    linkedinQuoteChannelProfile,
} from './channel-profile'
import { createLinkedInTextPublisher, type LinkedInFetcher } from './index'
import {
    linkedinChannelProfileValidationAdapter,
    parseLinkedInQuoteUrl,
    resolveLinkedInQuote,
} from './quote'

function api(responses: Record<string, () => Response>) {
    const calls: { path: string; headers: Headers }[] = []
    const fetcher = async (input: URL, init?: RequestInit) => {
        const path = decodeURIComponent(input.pathname)
        calls.push({ path, headers: new Headers(init?.headers) })
        const response = responses[path]
        return response ? response() : Response.json({ status: 404 }, { status: 404 })
    }
    return { calls, fetcher }
}

const published = (id: string, extra: object = {}) =>
    Response.json({ id, lifecycleState: 'PUBLISHED', ...extra })

describe('LinkedIn quote links', () => {
    it('names the post exactly from feed and embed links', () => {
        expect(
            parseLinkedInQuoteUrl('https://www.linkedin.com/feed/update/urn:li:share:7100/')
        ).toEqual({ urns: ['urn:li:share:7100'], exact: true })
        expect(
            parseLinkedInQuoteUrl(
                'https://www.linkedin.com/embed/feed/update/urn%3Ali%3AugcPost%3A7101'
            )
        ).toEqual({ urns: ['urn:li:ugcPost:7101'], exact: true })
    })

    it('tries both post kinds for a feed activity link', () => {
        const candidates = ['urn:li:share:7102', 'urn:li:ugcPost:7102']
        expect(
            parseLinkedInQuoteUrl('https://www.linkedin.com/feed/update/urn:li:activity:7102')
        ).toEqual({ urns: candidates, exact: false })
        expect(
            parseLinkedInQuoteUrl(
                'https://www.linkedin.com/posts/jane-doe_launch-day-activity-7102-AbCd?utm_source=share'
            )
        ).toEqual({ urns: candidates, exact: false })
    })

    it('refuses links that are not LinkedIn posts', () => {
        for (const value of [
            'https://www.linkedin.com/in/jane-doe',
            'https://linkedin.com.evil.example/feed/update/urn:li:share:1',
            'http://www.linkedin.com/feed/update/urn:li:share:1',
        ])
            expect(() => parseLinkedInQuoteUrl(value)).toThrow(QuoteTargetError)
    })
})

describe('LinkedIn quote resolution', () => {
    it('reads the post with the versioned Posts API and returns the URN that exists', async () => {
        const { calls, fetcher } = api({
            '/rest/posts/urn:li:ugcPost:7102': () => published('urn:li:ugcPost:7102'),
        })
        expect(
            await resolveLinkedInQuote(
                'https://www.linkedin.com/feed/update/urn:li:activity:7102',
                { accessToken: 'token', fetcher }
            )
        ).toBe('urn:li:ugcPost:7102')
        expect(calls.map(call => call.path)).toEqual([
            '/rest/posts/urn:li:share:7102',
            '/rest/posts/urn:li:ugcPost:7102',
        ])
        expect(calls[0]!.headers.get('authorization')).toBe('Bearer token')
        expect(calls[0]!.headers.get('linkedin-version')).toMatch(/^\d{6}$/)
        expect(calls[0]!.headers.get('x-restli-protocol-version')).toBe('2.0.0')
    })

    it('refuses posts whose author turned off reposts, and missing posts', async () => {
        const closed = api({
            '/rest/posts/urn:li:share:7100': () =>
                published('urn:li:share:7100', { isReshareDisabledByAuthor: true }),
        })
        await expect(
            resolveLinkedInQuote('https://www.linkedin.com/feed/update/urn:li:share:7100', {
                accessToken: 'token',
                fetcher: closed.fetcher,
            })
        ).rejects.toThrow('turned off reposts')
        await expect(
            resolveLinkedInQuote('https://www.linkedin.com/feed/update/urn:li:share:7199', {
                accessToken: 'token',
                fetcher: api({}).fetcher,
            })
        ).rejects.toThrow('could not be found')
        await expect(
            resolveLinkedInQuote(
                'https://www.linkedin.com/posts/alice_launch-activity-7300-abcd',
                { accessToken: 'token', fetcher: api({}).fetcher }
            )
        ).rejects.toThrow('Use the link from Embed this post')
    })

    it('passes an exact link on unread when the connection cannot read posts', async () => {
        const forbidden = () => Response.json({ status: 403 }, { status: 403 })
        expect(
            await resolveLinkedInQuote('https://www.linkedin.com/feed/update/urn:li:share:7100', {
                accessToken: 'token',
                fetcher: api({ '/rest/posts/urn:li:share:7100': forbidden }).fetcher,
            })
        ).toBe('urn:li:share:7100')
        await expect(
            resolveLinkedInQuote('https://www.linkedin.com/feed/update/urn:li:activity:7102', {
                accessToken: 'token',
                fetcher: api({ '/rest/posts/urn:li:share:7102': forbidden }).fetcher,
            })
        ).rejects.toThrow('Embed this post')
    })
})

describe('LinkedIn quote publication', () => {
    const input = {
        accessToken: 'token',
        destination: { type: 'organization' as const, id: '5' },
        commentary: 'Worth reading',
        quoteUrn: 'urn:li:share:7100',
    }

    it('sends reshareContext with the parent URN', async () => {
        let body: unknown
        const fetcher: LinkedInFetcher = async (_input, init) => {
            body = JSON.parse(String(init?.body))
            return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:8' } })
        }
        const outcome = await createLinkedInTextPublisher({ fetcher }).publishText(input)
        expect(outcome).toEqual({ type: 'published', externalId: 'urn:li:share:8' })
        expect(body).toMatchObject({
            author: 'urn:li:organization:5',
            commentary: 'Worth reading',
            reshareContext: { parent: 'urn:li:share:7100' },
        })
    })

    it('refuses an invalid parent and explains a refused repost', async () => {
        let calls = 0
        const fetcher: LinkedInFetcher = async () => {
            calls += 1
            return Response.json({ message: 'Resharing is disabled' }, { status: 422 })
        }
        const publisher = createLinkedInTextPublisher({ fetcher })
        expect(
            await publisher.publishText({ ...input, quoteUrn: 'urn:li:activity:7100' })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toBe(0)
        const refused = await publisher.publishText(input)
        expect(refused).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
        expect(refused.type === 'permanent_failure' && refused.errorMessage).toContain(
            'LinkedIn refused the repost'
        )
    })
})

describe('LinkedIn quote authoring', () => {
    it('adds the quote field on its own execution revision', () => {
        expect(linkedinQuoteChannelProfile.version).toBe(linkedinChannelProfile.version + 1)
        expect(linkedinQuoteChannelProfile.execution).toMatchObject({
            revision: LINKEDIN_QUOTE_EXECUTION_CONTRACT_REVISION,
        })
    })

    it('reports invalid links and attachments beside a repost', () => {
        const validate = (content: Record<string, unknown>) =>
            linkedinChannelProfileValidationAdapter
                .validate(linkedinQuoteChannelProfile, { commentary: 'Hi', ...content })
                .map(issue => issue.code)
        expect(validate({ quoteUrl: 'https://www.linkedin.com/in/jane' })).toEqual([
            'quote.url_invalid',
        ])
        expect(
            validate({
                quoteUrl: 'https://www.linkedin.com/feed/update/urn:li:share:1',
                media: [{ assetId: 'a' }],
            })
        ).toEqual(['quote.combination'])
        expect(
            validate({ quoteUrl: 'https://www.linkedin.com/feed/update/urn:li:share:1' })
        ).toEqual([])
        expect(
            linkedinChannelProfileValidationAdapter.validate(linkedinChannelProfile, {
                commentary: 'Hi',
                quoteUrl: 'nope',
            })
        ).toEqual([])
    })
})
