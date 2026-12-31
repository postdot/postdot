import { describe, expect, test } from 'bun:test'

import type { WebPageFetcher } from './web-fetch'
import type { WebSearchConfig, WebSearcher } from './web-search'
import {
    createAssistantWebAccess,
    createWebUsage,
    runAssistantWebTool,
    webFetchToolName,
    webSearchToolName,
} from './web-tools'

const config: WebSearchConfig = { provider: 'tinyfish', apiKey: 'tf-test-key-not-real' }
const day = Date.UTC(2026, 11, 6, 12)

function fixture(options: { enabled: boolean; searchesPerDay: number; pageReadsPerDay: number }) {
    const calls = { search: 0, page: 0 }
    const searcher = {
        async search() {
            calls.search += 1
            return [
                { title: 'Launch', url: 'https://news.example/a', snippet: 'Out.', source: 'News' },
            ]
        },
    } as unknown as WebSearcher
    const pages = {
        async fetch() {
            calls.page += 1
            return {
                url: 'https://news.example/a',
                title: 'Launch',
                markdown: 'Version 2.',
                truncated: false,
                retrievedAt: day,
            }
        },
    } as unknown as WebPageFetcher
    const state = { enabled: options.enabled }
    const web = createAssistantWebAccess({
        enabled: async () => state.enabled,
        settings: {
            current: () => config,
            budgets: () => ({
                searchesPerDay: options.searchesPerDay,
                pageReadsPerDay: options.pageReadsPerDay,
            }),
        },
        searcher,
        pages,
        usage: createWebUsage(),
    })
    return { web, calls, state }
}

describe('assistant web tools', () => {
    test('the labs switch gates execution, not only the tool list', async () => {
        const { web, calls, state } = fixture({
            enabled: false,
            searchesPerDay: 5,
            pageReadsPerDay: 5,
        })
        expect(await web.current()).toBeUndefined()
        const off = await runAssistantWebTool(
            webSearchToolName,
            { query: 'launch' },
            web,
            () => day
        )
        expect(off.text).toStartWith('Not done:')
        expect(off.text).toContain('Web search is off')
        expect(calls.search).toBe(0)

        // A page the person points at is read all the same, and no other.
        const said = async () => 'Write a post about news.example/a, please.'
        const read = (url: string) =>
            runAssistantWebTool(webFetchToolName, { url }, web, () => day, undefined, said)
        expect((await read('https://news.example/a')).text).toContain('Version 2.')
        expect((await read('https://news.example/a?leak=secret')).text).toStartWith('Not done:')
        expect((await read('https://other.example/a')).text).toStartWith('Not done:')
        expect(calls.page).toBe(1)

        state.enabled = true
        expect(await web.current()).toEqual({
            config,
            budgets: { searchesPerDay: 5, pageReadsPerDay: 5 },
        })
        const on = await runAssistantWebTool(webSearchToolName, { query: 'launch' }, web, () => day)
        expect(on.sources).toEqual([
            { url: 'https://news.example/a', title: 'Launch', retrievedAt: day },
        ])
        expect(calls.search).toBe(1)
    })

    test('daily budgets stop searches and page reads until the next UTC day', async () => {
        const { web, calls } = fixture({ enabled: true, searchesPerDay: 2, pageReadsPerDay: 1 })
        let now = day
        const search = () =>
            runAssistantWebTool(webSearchToolName, { query: 'launch' }, web, () => now)
        const read = () =>
            runAssistantWebTool(webFetchToolName, { url: 'https://news.example/a' }, web, () => now)

        expect((await search()).sources).toHaveLength(1)
        expect((await search()).sources).toHaveLength(1)
        const spent = await search()
        expect(spent.text).toContain('daily web search budget is used up')
        expect(spent.sources).toEqual([])
        expect(calls.search).toBe(2)

        expect((await read()).sources).toHaveLength(1)
        expect((await read()).text).toContain('daily page reading budget is used up')
        expect(calls.page).toBe(1)

        now = Date.UTC(2026, 11, 7, 0, 0, 1)
        expect((await search()).sources).toHaveLength(1)
        expect((await read()).sources).toHaveLength(1)
        expect(calls).toEqual({ search: 3, page: 2 })
    })
})
