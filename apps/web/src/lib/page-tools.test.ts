import { expect, test } from 'bun:test'

import { offerPageTools, textInput, type PageTool } from './page-tools'

const tool: PageTool = {
    name: 'postdot_search',
    title: 'Search',
    description: 'Finds posts',
    input: { type: 'object', properties: { query: { type: 'string' } } },
    effect: 'none',
    quotesOthers: true,
    run: async input => ({ asked: input }),
}

/** A browser of each age, and what it was given. */
function browser(place: 'toolManager' | 'document' | 'navigator' | 'none') {
    const given: { tool: any; signal: AbortSignal }[] = []
    const manager = {
        given,
        async registerTool(
            this: { given: typeof given },
            tool: object,
            options: { signal: AbortSignal }
        ) {
            this.given.push({ tool, signal: options.signal })
        },
    }
    const page = {
        document: place === 'document' ? { modelContext: manager } : {},
        navigator: place === 'navigator' ? { modelContext: manager } : {},
        ...(place === 'toolManager' ? { toolManager: manager } : {}),
    } as unknown as Window
    return { given, page }
}

test('says the same tool in the shape each browser reads', async () => {
    const signal = new AbortController().signal
    for (const place of ['document', 'navigator'] as const) {
        const { given, page } = browser(place)
        expect(offerPageTools([tool], signal, page)).toBe(1)
        expect(given[0]!.tool).toMatchObject({
            name: 'postdot_search',
            description: 'Finds posts',
            annotations: { readOnlyHint: true },
        })
        expect(await given[0]!.tool.execute({ query: 'a' })).toEqual({ asked: { query: 'a' } })
    }
    const { given, page } = browser('toolManager')
    offerPageTools([tool], signal, page)
    expect(given[0]!.tool.naturalLanguageProperties).toMatchObject({
        title: 'Search',
        annotations: { effectHint: 'none', outputTrustHint: 'untrusted' },
    })
    expect(given[0]!.signal).toBe(signal)
})

test('offers nothing where the browser has no such thing', () => {
    const { page } = browser('none')
    expect(offerPageTools([tool], new AbortController().signal, page)).toBe(0)
})

test('an agent is told what is wrong with what it gave', async () => {
    expect(textInput({ text: ' Hi ' }, 'text', 10)).toBe('Hi')
    for (const value of [undefined, 3, '  ', 'x'.repeat(11)])
        expect(() => textInput({ text: value }, 'text', 10)).toThrow('"text"')
})
