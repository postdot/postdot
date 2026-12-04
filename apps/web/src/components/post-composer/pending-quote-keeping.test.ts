import { expect, test } from 'bun:test'

import { QueryClient } from '@tanstack/react-query'

import { keepQuotes, keepQuotesThenRewrite, type PendingQuoteApi } from './pending-quote-keeping'

const quote = (id: string, text: string) => ({ id, label: '', text, createdAt: 1 })
const key = ['pending-quotes']

function fakeApi(
    waiting: readonly { id: string }[],
    added: readonly (readonly { id: string }[] | Error)[]
) {
    const removed: string[] = []
    const results = [...added]
    const api: PendingQuoteApi = {
        listPostPendingQuotes: async () => ({ pendingQuotes: waiting }),
        addPostPendingQuote: async () => {
            const next = results.shift()
            if (!next || next instanceof Error) throw next ?? new Error('unexpected')
            return { pendingQuotes: next }
        },
        removePostPendingQuote: async (_project, _post, id) => {
            removed.push(id)
            return { pendingQuotes: waiting }
        },
    }
    return { api, removed }
}

test('a split keeps nothing when one of its quotes cannot be kept', async () => {
    const waiting = quote('waiting', 'Already waiting')
    const { api, removed } = fakeApi(
        [waiting],
        [[waiting, quote('first', 'First')], new Error('pending_quote_limit')]
    )
    await expect(
        keepQuotes(api, new QueryClient(), key, 'project', 'post', [
            { label: '', text: 'First' },
            { label: '', text: 'Second' },
        ])
    ).rejects.toThrow('pending_quote_limit')
    expect(removed).toEqual(['first'])
})

test('a split returns only the quotes it added', async () => {
    const waiting = quote('waiting', 'Same')
    const { api, removed } = fakeApi([waiting], [[waiting], [waiting, quote('new', 'New')]])
    const kept = await keepQuotes(api, new QueryClient(), key, 'project', 'post', [
        { label: '', text: 'Same' },
        { label: '', text: 'New' },
    ])
    expect(kept).toEqual(['new'])
    expect(removed).toEqual([])
})

/** A post text that changes while its quotes are saved, as typing does. */
function typingDuringSave(initial: string) {
    let text = initial
    const quotesOf = (value: string) =>
        value.includes('[Post')
            ? [...value.matchAll(/\[Quote\] (.+)/g)].map(match => ({ label: '', text: match[1]! }))
            : null
    return {
        type: (next: string) => {
            text = next
        },
        read: () => text,
        quotes: () => quotesOf(text),
        rewrite: () => {
            const before = text
            text = text.replace(/\[Post \d\/\d\] /g, '').replace(/\n?\[Quote\] .+/g, '')
            return () => {
                text = before
            }
        },
    }
}

test('removing the markers keeps what was typed while the quotes were saved', async () => {
    const post = typingDuringSave('[Post 1/2] One\n[Post 2/2] Two\n[Quote] Q')
    const kept: string[][] = []
    const result = await keepQuotesThenRewrite({
        quotes: post.quotes,
        keep: async quotes => {
            kept.push(quotes.map(quote => quote.text))
            post.type('[Post 1/2] One, typed meanwhile\n[Post 2/2] Two\n[Quote] Q')
            return ['q1']
        },
        forget: () => {
            throw new Error('nothing to forget')
        },
        rewrite: post.rewrite,
    })
    expect(post.read()).toBe('One, typed meanwhile\nTwo')
    expect(kept).toEqual([['Q']])
    expect(result?.kept).toEqual(['q1'])
    result?.undo()
    expect(post.read()).toBe('[Post 1/2] One, typed meanwhile\n[Post 2/2] Two\n[Quote] Q')
})

test('a quote typed while the others were saved is kept before the markers go', async () => {
    const post = typingDuringSave('[Post 1/2] One\n[Post 2/2] Two\n[Quote] First')
    const kept: string[][] = []
    const result = await keepQuotesThenRewrite({
        quotes: post.quotes,
        keep: async quotes => {
            kept.push(quotes.map(quote => quote.text))
            if (kept.length === 1)
                post.type('[Post 1/2] One\n[Post 2/2] Two\n[Quote] First\n[Quote] Second')
            return [`q${kept.length}`]
        },
        forget: () => {},
        rewrite: post.rewrite,
    })
    expect(kept).toEqual([['First'], ['Second']])
    expect(result?.kept).toEqual(['q1', 'q2'])
    expect(post.read()).toBe('One\nTwo')
})

test('nothing is rewritten when the markers were removed by hand meanwhile', async () => {
    const post = typingDuringSave('[Post 1/2] One\n[Post 2/2] Two\n[Quote] Q')
    const forgotten: string[] = []
    const result = await keepQuotesThenRewrite({
        quotes: post.quotes,
        keep: async () => {
            post.type('Rewritten by hand')
            return ['q1']
        },
        forget: ids => forgotten.push(...ids),
        rewrite: () => {
            throw new Error('must not rewrite')
        },
    })
    expect(result).toBeNull()
    expect(post.read()).toBe('Rewritten by hand')
    expect(forgotten).toEqual(['q1'])
})

test('a failed save leaves the text and removes the quotes kept for it', async () => {
    const post = typingDuringSave('[Post 1/2] One\n[Post 2/2] Two\n[Quote] First')
    const forgotten: string[] = []
    let round = 0
    await expect(
        keepQuotesThenRewrite({
            quotes: post.quotes,
            keep: async () => {
                round += 1
                if (round === 1) {
                    post.type('[Post 1/2] One\n[Post 2/2] Two\n[Quote] First\n[Quote] Second')
                    return ['q1']
                }
                throw new Error('pending_quote_limit')
            },
            forget: ids => forgotten.push(...ids),
            rewrite: () => {
                throw new Error('must not rewrite')
            },
        })
    ).rejects.toThrow('pending_quote_limit')
    expect(forgotten).toEqual(['q1'])
    expect(post.read()).toContain('[Post 1/2]')
})
