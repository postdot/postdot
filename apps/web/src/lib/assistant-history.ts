import type { AssistantReasoningLevel } from '@postdot/core/assistant-models'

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

export async function assistantRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`/api/assistant${path}`, init)
    if (!response.ok) throw new Error(`Assistant request failed (${response.status})`)
    return response.json() as Promise<T>
}
