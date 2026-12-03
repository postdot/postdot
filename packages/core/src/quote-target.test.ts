import { describe, expect, it } from 'bun:test'

import type { ChannelProfileDefinition } from './channel-profile'
import {
    fetchQuoteData,
    parseQuoteUrl,
    QuoteTargetError,
    QuoteTargetForbiddenError,
    quoteUrlIssues,
    readQuoteApprovalPolicy,
    withQuoteAuthoring,
} from './quote-target'

const base = {
    id: 'synthetic',
    version: 3,
    profileHash: 'p',
    schemaHash: 's',
    contentSchema: { type: 'object', properties: { text: { type: 'string' } } },
    capabilities: { revision: 'c' },
    execution: { kind: 'built_in', contractId: 'synthetic', revision: 'post-v1' },
} as unknown as ChannelProfileDefinition

describe('quote authoring', () => {
    it('adds the quote fields on a new profile and execution revision', () => {
        const profile = withQuoteAuthoring(base, 'post-v2', true)
        expect(profile.version).toBe(4)
        expect(profile.execution).toEqual({
            kind: 'built_in',
            contractId: 'synthetic',
            revision: 'post-v2',
        })
        expect(Object.keys((profile.contentSchema as { properties: object }).properties)).toEqual([
            'text',
            'quoteUrl',
            'quoteApprovalPolicy',
        ])
        expect(
            Object.keys(
                (withQuoteAuthoring(base, 'post-v2').contentSchema as { properties: object })
                    .properties
            )
        ).toEqual(['text', 'quoteUrl'])
        expect(() =>
            withQuoteAuthoring({ ...base, execution: { kind: 'manual' } } as never, 'x')
        ).toThrow('native execution')
    })

    it('accepts only plain HTTPS links and known approval policies', () => {
        expect(parseQuoteUrl('https://example.com/post/1')?.hostname).toBe('example.com')
        for (const value of [
            'http://example.com/post',
            'https://user:secret@example.com/post',
            'https://example.com:8443/post',
            `https://example.com/${'a'.repeat(2048)}`,
            null,
        ])
            expect(parseQuoteUrl(value)).toBeNull()
        expect(readQuoteApprovalPolicy('followers')).toBe('followers')
        expect(readQuoteApprovalPolicy('everyone')).toBeUndefined()
    })

    it('reports a parser refusal as an issue on the quote field', () => {
        const parse = () => {
            throw new QuoteTargetError('Enter the link of a post')
        }
        expect(quoteUrlIssues({}, parse)).toEqual([])
        expect(quoteUrlIssues({ quoteUrl: 'x' }, parse)).toEqual([
            {
                path: '/quoteUrl',
                code: 'quote.url_invalid',
                message: 'Enter the link of a post',
                severity: 'error',
                source: 'capability',
            },
        ])
        expect(() =>
            quoteUrlIssues({ quoteUrl: 'x' }, () => {
                throw new Error('bug')
            })
        ).toThrow('bug')
    })
})

describe('quote target reads', () => {
    const url = new URL('https://platform.example/post')
    const reply = (response: Response | Error) => async () => {
        if (response instanceof Error) throw response
        return response
    }

    it('sends the token, refuses redirects and returns the JSON body', async () => {
        let init: RequestInit | undefined
        const body = await fetchQuoteData(
            url,
            async (_input, request) => {
                init = request
                return Response.json({ ok: true })
            },
            { accessToken: 'token', headers: { 'x-version': '1' } }
        )
        expect(body).toEqual({ ok: true })
        expect(init?.redirect).toBe('error')
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token')
        expect(new Headers(init?.headers).get('x-version')).toBe('1')
    })

    it('maps platform answers to bounded author-facing errors', async () => {
        await expect(
            fetchQuoteData(url, reply(new Response(null, { status: 404 })))
        ).rejects.toThrow('could not be found')
        await expect(
            fetchQuoteData(url, reply(new Response(null, { status: 403 })))
        ).rejects.toBeInstanceOf(QuoteTargetForbiddenError)
        await expect(
            fetchQuoteData(url, reply(new Response(null, { status: 503 })))
        ).rejects.toThrow('Try again')
        await expect(fetchQuoteData(url, reply(new Error('offline')))).rejects.toThrow('Try again')
        await expect(fetchQuoteData(url, reply(new Response('<html>')))).rejects.toThrow(
            'invalid response'
        )
        expect(
            await fetchQuoteData(url, reply(new Response(null, { status: 400 })), {
                absentStatuses: [400],
            })
        ).toBeNull()
    })
})
