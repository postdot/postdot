// cspell:ignore mistralai
import { expect, test } from 'bun:test'

import type { AssistantPickerConnection } from './assistant-history'
import { modelLabel, modelMarkName, showsFreeBadge } from './assistant-model-display'

test('uses catalog names and falls back to readable OpenRouter model IDs', () => {
    expect(modelLabel({ id: 'qwen/qwen-3:free', name: 'Qwen: Qwen 3 (free)' }, 'openrouter')).toBe(
        'Qwen: Qwen 3'
    )
    expect(
        modelLabel(
            { id: 'google/gemma-4-26b-a4b-it:free', name: 'Google: Gemma 4 26B A4B  (free)' },
            'openrouter'
        )
    ).toBe('Google: Gemma 4 26B A4B')
    expect(modelLabel({ id: 'meta-llama/llama-3-instruct:free' }, 'openrouter')).toBe(
        'Llama 3 Instruct'
    )
    expect(modelLabel({ id: 'openai/gpt-5-mini' }, 'openrouter')).toBe('GPT 5 Mini')
    expect(modelLabel({ id: 'local/model:free' }, 'openai-compatible')).toBe('local/model:free')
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
})
