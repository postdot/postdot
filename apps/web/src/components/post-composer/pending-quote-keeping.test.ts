import { expect, test } from 'bun:test'

import { QueryClient } from '@tanstack/react-query'

import { keepQuotes, type PendingQuoteApi } from './pending-quote-keeping'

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
