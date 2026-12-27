// cspell:ignore kimi deepseek mistralai opencode

/** How the models of an installation are named and found, in Studio and in the phone app. */

export type AssistantProviderKind =
    | 'openai-compatible'
    | 'openai'
    | 'anthropic'
    | 'google'
    | 'openrouter'
    | 'opencode'
    | 'opencode-go'
    | 'mistral'
    | 'meta'
    | 'deepseek'
    | 'groq'
    | 'minimax'
    | 'moonshotai'
    | 'vercel-ai-gateway'
    | 'xai'
    | 'zai'

/**
 * Services with one platform for China and one for the rest of the world: a key works only on the
 * platform that issued it. The address of China is kept as the connection's address; an empty
 * one means international.
 */
export const assistantRegions: Partial<
    Record<AssistantProviderKind, { readonly international: string; readonly china: string }>
> = {
    minimax: {
        international: 'https://api.minimax.io/anthropic',
        china: 'https://api.minimaxi.com/anthropic',
    },
    moonshotai: {
        international: 'https://api.moonshot.ai/v1',
        china: 'https://api.moonshot.cn/v1',
    },
    // Never `/api/coding/paas/v4`: that address is the GLM Coding Plan, closed to other apps.
    zai: {
        international: 'https://api.z.ai/api/paas/v4',
        china: 'https://open.bigmodel.cn/api/paas/v4',
    },
}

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
    /** Told by the service, for the ones whose names do not say it. */
    readonly free?: boolean
    /** What is sent to this model may be used to train it. */
    readonly trainsOnData?: boolean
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
    provider: AssistantProviderKind | undefined,
    free = false
) {
    return free || (provider === 'openrouter' && id?.endsWith(':free') === true)
}

export function modelLabel(model: AssistantModel, provider: AssistantPickerConnection['provider']) {
    const bareId = showsFreeBadge(model.id, provider) ? model.id.slice(0, -5) : model.id
    const name =
        provider === 'openrouter'
            ? // The mark in front of it says who made it.
              model.name?.replace(/\s*\(free\)\s*$/i, '').replace(/^[^:]{1,40}:\s+(?=\S)/, '')
            : model.name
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

/** The first words of a name, where there is room for about eight letters: `Gemma 4`. */
export function shortModelLabel(name: string): string {
    const bare = (name.split('/').at(-1) ?? name).replace(/^claude[\s-]+(?=\S)/i, '')
    const [first = '', ...others] = bare.split(/(?=[\s:-])/u)
    let short = first
    for (const word of others) {
        if (short.length + word.length > 10) break
        short += word
    }
    return short
}

const authorAliases = new Map([
    ['meta-llama', 'meta'],
    ['mistralai', 'mistral'],
    ['alibaba', 'qwen'],
    ['spacexai', 'x-ai'],
    ['xai', 'x-ai'],
    ['z-ai', 'zai'],
])

const modelAuthors = [
    'anthropic',
    'deepseek',
    'google',
    'meta',
    'minimax',
    'mistral',
    'moonshotai',
    'openai',
    'qwen',
    'x-ai',
    'zai',
] as const

/** OpenCode names models without their maker: `gpt-6.2-sol`, `qwen3.8-max`. */
const modelFamilies: readonly (readonly [RegExp, (typeof modelAuthors)[number]])[] = [
    [/^claude/, 'anthropic'],
    [/^deepseek/, 'deepseek'],
    [/^gemini/, 'google'],
    [/^muse/, 'meta'],
    [/^mistral/, 'mistral'],
    [/^kimi/, 'moonshotai'],
    [/^glm/, 'zai'],
    [/^minimax/, 'minimax'],
    [/^gpt/, 'openai'],
    [/^qwen/, 'qwen'],
    [/^grok/, 'x-ai'],
]

export function modelMarkName(
    connection: AssistantPickerConnection | undefined,
    modelId: string | undefined
) {
    const provider = connection?.provider
    if (
        (provider === 'openrouter' || provider === 'vercel-ai-gateway' || provider === 'groq') &&
        modelId?.includes('/')
    ) {
        const slug = modelId.split('/', 1)[0]!.replace(/^~/, '').toLowerCase()
        const author = authorAliases.get(slug) ?? slug
        const mark = modelAuthors.find(name => name === author)
        if (mark) return mark
    }
    if (provider === 'opencode' || provider === 'opencode-go')
        return modelFamilies.find(([name]) => name.test(modelId ?? ''))?.[1] ?? 'opencode'
    if (provider === 'openai-compatible') {
        return /\bollama\b/i.test(connection?.label ?? '') ? 'ollama' : undefined
    }
    // The only logo Groq publishes is its whole name, unreadable at this size.
    if (provider === 'groq') return undefined
    return provider === 'xai' ? 'x-ai' : provider
}

/** The OpenCode mark, which the icon set of the other makers does not have. */
export const openCodeMark = {
    width: 320,
    height: 320,
    body: '<path fill="currentColor" fill-opacity=".4" d="M224 128v128H96V128z"/><path fill="currentColor" fill-rule="evenodd" d="M288 320H32V0h256zM224 64H96v192h128z" clip-rule="evenodd"/>',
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
        // Its first name, Zen, is still how most people know it.
        case 'opencode':
            return 'OpenCode Models (Zen)'
        case 'opencode-go':
            return 'OpenCode Go'
        case 'mistral':
            return 'Mistral'
        case 'meta':
            return 'Meta (Muse)'
        case 'deepseek':
            return 'DeepSeek'
        case 'groq':
            return 'Groq'
        case 'minimax':
            return 'MiniMax'
        case 'moonshotai':
            return 'Kimi (Moonshot AI)'
        case 'vercel-ai-gateway':
            return 'Vercel AI Gateway'
        case 'xai':
            return 'xAI (Grok)'
        case 'zai':
            return 'Z.ai (GLM)'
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
                    model.name ?? '',
                    modelLabel(model, connection.provider),
                    model.note ?? '',
                    connection.displayName,
                ].some(text => text.toLowerCase().includes(query))
            ),
        }))
        .filter(({ models }) => models.length > 0)
}

/**
 * What else could answer when the provider of a conversation cannot: one model of each other
 * connection, a few at most. The limit reached is that of the provider, so its own models are out.
 */
export function assistantAlternatives(
    connections: readonly AssistantPickerConnection[],
    connectionId: string | undefined
) {
    return connections
        .flatMap(({ id, provider, models: [model] }) =>
            id === connectionId || model === undefined
                ? []
                : [{ connectionId: id, provider, model }]
        )
        .slice(0, 3)
}
