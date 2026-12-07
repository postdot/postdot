import type { SharedAssistantActor } from './shared-assistant-conversation-store'

/**
 * The ceiling a shared turn was admitted under, as the turn row stores it: the projects the author
 * could edit at that moment, plus the key they used, if any.
 */
export type SharedAdmissionCeiling = {
    readonly projectIds: readonly string[]
    readonly key?: SharedAssistantActor['key']
}

/**
 * Reads a stored admission ceiling. A row that cannot be parsed, or that does not carry a list of
 * project ids, reads as `null`: every caller then refuses instead of throwing inside a turn, so a
 * damaged row closes the effect path rather than the whole conversation.
 */
export function readSharedAdmissionCeiling(value: string): SharedAdmissionCeiling | null {
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return null
    }
    if (parsed === null || typeof parsed !== 'object') return null
    const record = parsed as { projectIds?: unknown; key?: SharedAssistantActor['key'] }
    if (
        !Array.isArray(record.projectIds) ||
        !record.projectIds.every(projectId => typeof projectId === 'string')
    )
        return null
    const projectIds = record.projectIds as string[]
    return record.key === undefined ? { projectIds } : { projectIds, key: record.key }
}
