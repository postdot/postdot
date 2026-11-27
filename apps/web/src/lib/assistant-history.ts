export interface AssistantModel {
    readonly id: string
    readonly note?: string
}

export interface AssistantHistoryRow {
    readonly id: string
    readonly title: string
    readonly model: string
    readonly updatedAt: number
    readonly pinned: number
    readonly pending: number
}

export async function assistantRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`/api/assistant${path}`, init)
    if (!response.ok) throw new Error(`Assistant request failed (${response.status})`)
    return response.json() as Promise<T>
}
