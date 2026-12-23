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

export interface AssistantSearchResult {
    readonly id: string
    readonly title: string
    readonly messageId: string | null
    readonly snippet: string | null
}

export interface AssistantHistoryRow {
    readonly id: string
    readonly title: string
    readonly connectionId?: string
    readonly model: string
    readonly reasoningLevel?: AssistantReasoningLevel | null
    readonly updatedAt: number
    readonly pinned: number
    readonly pending: number
    /** The project of the newest message. */
    readonly projectId?: string | null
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

export async function assistantRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`/api/assistant${path}`, init)
    if (!response.ok) throw new Error(`Assistant request failed (${response.status})`)
    return response.json() as Promise<T>
}
