// cspell:ignore kimi deepseek mistralai

/** How the models of an installation are named and found, in Studio and in the phone app. */

export type AssistantProviderKind =
    | 'openai-compatible'
    | 'openai'
    | 'anthropic'
    | 'google'
    | 'openrouter'

export type AssistantReasoningLevel =
    | 'off'
    | 'minimal'
    | 'low'
    | 'medium'
    | 'high'
    | 'xhigh'
    | 'max'

export interface AssistantModel {
    readonly id: string
    readonly name?: string
    readonly note?: string
    readonly connectionId?: string
    readonly reasoningLevels?: readonly AssistantReasoningLevel[]
}

export interface AssistantPickerConnection {
    readonly id: string
    readonly provider: AssistantProviderKind
    readonly label: string
    readonly models: readonly AssistantModel[]
}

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

export function assistantProviderDisplayName(
    provider: AssistantProviderKind,
    compatibleLabel: string
): string {
    switch (provider) {
        case 'openai':
            return 'OpenAI'
        case 'anthropic':
            return 'Anthropic'
        case 'google':
            return 'Google Gemini'
        case 'openrouter':
            return 'OpenRouter'
        case 'openai-compatible':
            return compatibleLabel
    }
}

export function assistantConnectionDisplayName(
    connection: {
        readonly provider: AssistantProviderKind
        readonly label: string
        readonly baseUrl?: string
    },
    compatibleLabel: string
): string {
    if (connection.label.trim() !== '') return connection.label.trim()
    if (connection.provider === 'openai-compatible' && connection.baseUrl) {
        try {
            return new URL(connection.baseUrl).host || compatibleLabel
        } catch {
            return compatibleLabel
        }
    }
    return assistantProviderDisplayName(connection.provider, compatibleLabel)
}

/** The models that match what is typed, by the connection they come from. */
export function filterAssistantModels<
    T extends AssistantPickerConnection & { readonly displayName: string },
>(
    connections: readonly T[],
    search: string,
    onlyConnectionId: string | null
): { readonly connection: T; readonly models: readonly AssistantModel[] }[] {
    const query = search.trim().toLowerCase()
    return connections
        .filter(({ id }) => onlyConnectionId === null || id === onlyConnectionId)
        .map(connection => ({
            connection,
            models: connection.models.filter(model =>
                [
                    model.id,
                    modelLabel(model, connection.provider),
                    model.note ?? '',
                    connection.displayName,
                ].some(text => text.toLowerCase().includes(query))
            ),
        }))
        .filter(({ models }) => models.length > 0)
}
