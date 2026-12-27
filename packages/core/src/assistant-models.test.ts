// cspell:ignore mistralai kimi
import { expect, test } from 'bun:test'

import {
    assistantAlternatives,
    filterAssistantModels,
    modelLabel,
    modelMarkName,
    shortModelLabel,
    showsFreeBadge,
    type AssistantPickerConnection,
} from './assistant-models'

test('uses catalog names and falls back to readable OpenRouter model IDs', () => {
    expect(modelLabel({ id: 'qwen/qwen-3:free', name: 'Qwen: Qwen 3 (free)' }, 'openrouter')).toBe(
        'Qwen 3'
    )
    expect(
        modelLabel(
            { id: 'google/gemma-4-26b-a4b-it:free', name: 'Google: Gemma 4 26B A4B  (free)' },
            'openrouter'
        )
    ).toBe('Gemma 4 26B A4B')
    expect(modelLabel({ id: 'meta-llama/llama-3-instruct:free' }, 'openrouter')).toBe(
        'Llama 3 Instruct'
    )
    expect(modelLabel({ id: 'openai/gpt-5-mini' }, 'openrouter')).toBe('GPT 5 Mini')
    expect(modelLabel({ id: 'local/model:free' }, 'openai-compatible')).toBe('local/model:free')
})

test('shortens a model name to its first words', () => {
    const short = (name: string) => shortModelLabel(name)
    expect(short('Gemma 4 26B A4B')).toBe('Gemma 4')
    expect(short('Mistral 5 Flash')).toBe('Mistral 5')
    expect(short('ERNIE 5.5 Flash Preview')).toBe('ERNIE 5.5')
    expect(short('Claude Opus 5.6')).toBe('Opus 5.6')
    expect(short('gpt-6-mini')).toBe('gpt-6-mini')
    expect(short('openai/gpt-oss-120b')).toBe('gpt-oss')
    expect(short('Supercalifragilistic')).toBe('Supercalifragilistic')
})

test('shows the free badge only for OpenRouter IDs with the exact :free variant', () => {
    expect(showsFreeBadge('qwen/qwen-3:free', 'openrouter')).toBe(true)
    expect(showsFreeBadge('google/gemma-4-31b-it:free', 'openrouter')).toBe(true)
    expect(showsFreeBadge('qwen/qwen-3', 'openrouter')).toBe(false)
    expect(showsFreeBadge('qwen/qwen-3:nitro', 'openrouter')).toBe(false)
    expect(showsFreeBadge('qwen/qwen-3:FREE', 'openrouter')).toBe(false)
    expect(showsFreeBadge('openrouter/free', 'openrouter')).toBe(false)
    expect(showsFreeBadge('local/model:free', 'openai-compatible')).toBe(false)
    expect(showsFreeBadge('openai/gpt-5:free', 'openai')).toBe(false)
    expect(showsFreeBadge(undefined, 'openrouter')).toBe(false)
    expect(showsFreeBadge('beam-contributor', 'opencode-go', true)).toBe(true)
})

test('maps OpenRouter authors and falls back to the connection mark', () => {
    const router: AssistantPickerConnection = {
        id: 'router',
        provider: 'openrouter',
        label: '',
        models: [],
    }
    expect(modelMarkName(router, 'meta-llama/llama-3')).toBe('meta')
    expect(modelMarkName(router, '~mistralai/mistral-small')).toBe('mistral')
    expect(modelMarkName(router, 'mistralai/mistral-small')).toBe('mistral')
    expect(modelMarkName(router, '~qwen/qwen-3:free')).toBe('qwen')
    expect(modelMarkName(router, 'unknown/model')).toBe('openrouter')
    expect(
        modelMarkName({ ...router, provider: 'openai-compatible', label: 'Local Ollama' }, 'local')
    ).toBe('ollama')
    expect(modelMarkName({ ...router, provider: 'openai-compatible' }, 'local')).toBeUndefined()
    expect(modelMarkName({ ...router, provider: 'google' }, 'mistralai/model')).toBe('google')
    expect(modelMarkName({ ...router, provider: 'mistral' }, 'zai-glm-5-4')).toBe('mistral')
    expect(modelMarkName({ ...router, provider: 'meta' }, 'muse-spark-1.3')).toBe('meta')
    const openCode = { ...router, provider: 'opencode-go' as const }
    expect(modelMarkName(openCode, 'claude-haiku-5-5')).toBe('anthropic')
    expect(modelMarkName(openCode, 'kimi-k3')).toBe('moonshotai')
    expect(modelMarkName(openCode, 'beam')).toBe('opencode')
    const vercel = { ...router, provider: 'vercel-ai-gateway' as const }
    expect(modelMarkName(vercel, 'spacexai/grok-4.7')).toBe('x-ai')
    expect(modelMarkName(vercel, 'tencent/hy4')).toBe('vercel-ai-gateway')
    expect(modelMarkName({ ...router, provider: 'groq' }, 'qwen/qwen3.8-27b')).toBe('qwen')
    expect(modelMarkName({ ...router, provider: 'xai' }, 'grok-4.7')).toBe('x-ai')
    expect(modelMarkName(openCode, undefined)).toBe('opencode')
})

test('finds a model by its name, its note or its connection, in one connection or in all', () => {
    const connections = [
        {
            id: 'a',
            provider: 'openrouter' as const,
            label: '',
            displayName: 'OpenRouter',
            models: [
                { id: 'qwen/qwen-3:free', name: 'Qwen: Qwen 3 (free)' },
                { id: 'google/gemma-4:free', name: 'Google: Gemma 4', note: 'Short drafts' },
            ],
        },
        {
            id: 'b',
            provider: 'openai' as const,
            label: 'Work',
            displayName: 'Work',
            models: [{ id: 'gpt-6' }],
        },
    ]
    const found = (search: string, only: string | null = null) =>
        filterAssistantModels(connections, search, only).flatMap(({ models }) =>
            models.map(({ id }) => id)
        )
    expect(found('')).toEqual(['qwen/qwen-3:free', 'google/gemma-4:free', 'gpt-6'])
    expect(found('drafts')).toEqual(['google/gemma-4:free'])
    expect(found('WORK')).toEqual(['gpt-6'])
    expect(found('', 'b')).toEqual(['gpt-6'])
    expect(found('qwen', 'b')).toEqual([])
})

test('offers a model of each other connection when a provider cannot answer', () => {
    const connection = (id: string, ...models: string[]) => ({
        id,
        provider: 'mistral' as const,
        label: id,
        models: models.map(model => ({ id: model })),
    })
    const connections = [
        connection('free', 'a', 'b'),
        connection('paid', 'c', 'd'),
        connection('empty'),
    ]
    expect(
        assistantAlternatives(connections, 'free').map(({ connectionId, model }) => [
            connectionId,
            model.id,
        ])
    ).toEqual([['paid', 'c']])
})
