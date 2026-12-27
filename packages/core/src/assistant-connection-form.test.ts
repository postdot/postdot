import { expect, test } from 'bun:test'

import {
    assistantConnectionInput,
    assistantConnectionKeepsKey,
    assistantConnectionStart,
    withCatalogModel,
} from './assistant-connection-form'
import { assistantRegions } from './assistant-models'

const stored = {
    provider: 'openai-compatible' as const,
    label: 'Home',
    baseUrl: 'http://models.test:11434/v1',
    enabled: true,
    models: [{ id: 'llama', images: true }],
    contextWindow: 8000,
    hasApiKey: true,
}

test('sends what was typed without its empty lines, and the key only when it changed', () => {
    const form = assistantConnectionStart(stored)
    form.models = [...form.models, { id: '  ', note: 'nothing' }, { id: ' qwen ', note: ' ' }]
    expect(assistantConnectionInput(form)).toEqual({
        provider: 'openai-compatible',
        label: 'Home',
        baseUrl: 'http://models.test:11434/v1',
        enabled: true,
        models: [{ id: 'llama', images: true }, { id: 'qwen' }],
        contextWindow: 8000,
    })
    expect(assistantConnectionInput({ ...form, apiKey: null })).toHaveProperty('apiKey', null)
})

test('a stored key stays with its server and never follows to another one', () => {
    const form = assistantConnectionStart(stored)
    const keeps = (change: Partial<typeof form>) =>
        assistantConnectionKeepsKey({ ...form, ...change }, stored)
    expect(keeps({})).toBe(true)
    expect(keeps({ baseUrl: 'http://models.test:11434/v2' })).toBe(true)
    expect(keeps({ baseUrl: 'http://other.test/v1' })).toBe(false)
    expect(keeps({ provider: 'openai' })).toBe(false)
    expect(keeps({ apiKey: null })).toBe(false)
})

test('a model of the catalog fills the empty line first and is never there twice', () => {
    const one = withCatalogModel([{ id: '' }], 'gpt-6')
    expect(one.map(({ id }) => id)).toEqual(['gpt-6'])
    const two = withCatalogModel(one, 'gpt-6-mini')
    expect(two.map(({ id }) => id)).toEqual(['gpt-6', 'gpt-6-mini'])
    expect(withCatalogModel(two, 'gpt-6')).toEqual(two)
})

test('a key follows neither to the other platform of a service nor back', () => {
    const international = {
        ...stored,
        provider: 'moonshotai' as const,
        baseUrl: '',
        models: [{ id: 'kimi-k3' }],
    }
    const china = { ...international, baseUrl: assistantRegions.moonshotai!.china }
    expect(assistantConnectionKeepsKey(assistantConnectionStart(international), china)).toBe(false)
    expect(assistantConnectionKeepsKey(assistantConnectionStart(china), international)).toBe(false)
    expect(assistantConnectionKeepsKey(assistantConnectionStart(china), china)).toBe(true)
    expect(assistantConnectionInput(assistantConnectionStart(china)).baseUrl).toBe(china.baseUrl)
})

test('the address of a former choice is not sent to a service that has its own', () => {
    const form = assistantConnectionStart(stored)
    for (const provider of ['moonshotai', 'groq'] as const)
        expect(assistantConnectionInput({ ...form, provider }).baseUrl).toBe('')
})
