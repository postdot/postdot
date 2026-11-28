import { describe, expect, test } from 'bun:test'

import {
    AssistantSettingsError,
    createAssistantSettingsService,
    defaultAssistantLimits,
    type AssistantSettingsInput,
} from './settings'

function memoryStore() {
    let value: string | null = null
    return {
        read: async () => value,
        write: async (payload: string) => {
            value = payload
        },
        peek: () => value,
    }
}

const ollama: AssistantSettingsInput = {
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'http://ollama:11434/v1',
    model: 'qwen3:8b',
    contextWindow: 32_000,
    limits: defaultAssistantLimits,
}

describe('assistant settings', () => {
    test('is off with nothing configured', async () => {
        const service = await createAssistantSettingsService({ store: memoryStore() })
        expect(service.current()).toBeUndefined()
        expect(service.view()).toMatchObject({ enabled: false, source: 'none', hasApiKey: false })
    })

    test('uses the deployment provider until settings are saved', async () => {
        const store = memoryStore()
        const service = await createAssistantSettingsService({
            store,
            initial: {
                provider: 'openrouter',
                model: 'google/gemma-4-31b-it:free',
                apiKey: 'sk-or',
            },
        })
        expect(service.view()).toMatchObject({
            enabled: true,
            provider: 'openrouter',
            source: 'deployment',
            hasApiKey: true,
        })
        expect(service.current()?.apiKey).toBe('sk-or')

        await service.save({ ...ollama, enabled: false })
        expect(service.view().source).toBe('database')
        expect(service.current()).toBeUndefined()
    })

    test('keeps the stored key when omitted and removes it with null, never showing it', async () => {
        const store = memoryStore()
        let changes = 0
        const service = await createAssistantSettingsService({
            store,
            onChange: () => changes++,
        })
        await service.save({
            ...ollama,
            provider: 'anthropic',
            model: 'claude-sonnet-5-5',
            apiKey: 'sk-ant-secret',
        })
        expect(JSON.stringify(service.view())).not.toContain('sk-ant-secret')
        expect(service.view().baseUrl).toBe('')

        await service.save({ ...ollama, provider: 'anthropic', model: 'claude-sonnet-5-5' })
        expect(service.current()?.apiKey).toBe('sk-ant-secret')

        await expect(
            service.save({ ...ollama, provider: 'anthropic', model: 'x', apiKey: null })
        ).rejects.toThrow(AssistantSettingsError)
        await service.save({ ...ollama, apiKey: null })
        expect(service.view().hasApiKey).toBe(false)
        expect(changes).toBe(3)
    })

    test('explains what is missing', async () => {
        const service = await createAssistantSettingsService({ store: memoryStore() })
        const reason = async (input: AssistantSettingsInput) => {
            try {
                await service.save(input)
                return 'saved'
            } catch (error) {
                return error instanceof AssistantSettingsError ? error.reason : 'other'
            }
        }
        expect(await reason({ ...ollama, model: ' ' })).toBe('missing_fields')
        expect(await reason({ ...ollama, baseUrl: 'ollama:11434' })).toBe('invalid_base_url')
        expect(await reason({ ...ollama, baseUrl: 'http://user:pass@ollama:11434/v1' })).toBe(
            'invalid_base_url'
        )
        expect(await reason({ ...ollama, baseUrl: 'http://ollama:11434/v1?x=1' })).toBe(
            'invalid_base_url'
        )
        expect(await reason({ ...ollama, baseUrl: 'http://169.254.169.254/v1' })).toBe(
            'invalid_base_url'
        )
        expect(await reason({ ...ollama, provider: 'openai', model: 'gpt-5' })).toBe(
            'missing_api_key'
        )
        expect(await reason({ ...ollama, enabled: false, model: '' })).toBe('saved')
    })

    test('a connection test candidate uses the stored key only for the same destination', async () => {
        const store = memoryStore()
        const service = await createAssistantSettingsService({ store })
        await service.save({ ...ollama, provider: 'openai', model: 'gpt-5', apiKey: 'sk-1' })
        const before = store.peek()
        const candidate = service.candidate({ ...ollama, provider: 'openai', model: 'gpt-5-mini' })
        expect(candidate).toMatchObject({ model: 'gpt-5-mini', apiKey: 'sk-1' })
        expect(service.candidate(ollama).apiKey).toBeUndefined()
        expect(store.peek()).toBe(before)
    })
})

test('keeps enabled models, notes and the default together', async () => {
    const store = memoryStore()
    const service = await createAssistantSettingsService({ store })
    const models = [{ id: ollama.model }, { id: 'small', note: 'Fast' }]
    await service.save({ ...ollama, models })
    await expect(service.save({ ...ollama, model: 'missing', models })).rejects.toThrow(
        AssistantSettingsError
    )
    await service.save({ ...ollama, model: 'small' })
    expect(service.view()).toMatchObject({ model: 'small', models })
    const reloaded = await createAssistantSettingsService({ store })
    expect(reloaded.current()?.models).toEqual(models)
})
