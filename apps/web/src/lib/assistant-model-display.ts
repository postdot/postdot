// cspell:ignore kimi deepseek mistralai
import type {
    AssistantModel,
    AssistantPickerConnection,
    AssistantProviderKind,
} from './assistant-history'

export function showsFreeBadge(
    id: string | undefined,
    provider: AssistantProviderKind | undefined
) {
    return provider === 'openrouter' && id?.endsWith(':free') === true
}

export function modelLabel(model: AssistantModel, provider: AssistantPickerConnection['provider']) {
    const bareId = showsFreeBadge(model.id, provider) ? model.id.slice(0, -5) : model.id
    const name =
        provider === 'openrouter' ? model.name?.replace(/\s*\(free\)\s*$/i, '') : model.name
    if (name && name !== bareId && name !== model.id) return name
    if (provider !== 'openrouter' || !bareId.includes('/')) return bareId
    return (bareId.split('/')[1] ?? bareId)
        .replaceAll('-', ' ')
        .replace(
            /\b(ernie|gpt|kimi|llama|preview|flash|mini|instruct|gemini|claude|qwen|deepseek)\b/gi,
            word =>
                /^(ernie|gpt)$/i.test(word)
                    ? word.toUpperCase()
                    : word[0]!.toUpperCase() + word.slice(1)
        )
}

const authorAliases = new Map([
    ['meta-llama', 'meta'],
    ['mistralai', 'mistral'],
])

const modelAuthors = [
    'anthropic',
    'deepseek',
    'google',
    'meta',
    'mistral',
    'openai',
    'qwen',
    'x-ai',
] as const

export function modelMarkName(
    connection: AssistantPickerConnection | undefined,
    modelId: string | undefined
) {
    const provider = connection?.provider
    if (provider === 'openrouter' && modelId?.includes('/')) {
        const slug = modelId.split('/', 1)[0]!.replace(/^~/, '').toLowerCase()
        const author = authorAliases.get(slug) ?? slug
        const mark = modelAuthors.find(name => name === author)
        if (mark) return mark
    }
    if (provider === 'openai-compatible') {
        return /\bollama\b/i.test(connection?.label ?? '') ? 'ollama' : undefined
    }
    return provider
}
