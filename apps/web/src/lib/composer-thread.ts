import type { PublicationThreadMessageDraft } from '@/lib/publication-authoring'

/**
 * The thread path a channel profile declares, or null when it publishes one message only.
 * Provider modules keep their own path, so a channel without one is never given a thread.
 */
export function profileThreadPath(profile: unknown): string | null {
    if (typeof profile !== 'object' || profile === null) return null
    const schema = (profile as { contentSchema?: unknown }).contentSchema
    if (typeof schema !== 'object' || schema === null) return null
    const properties = (schema as { properties?: unknown }).properties
    if (typeof properties !== 'object' || properties === null) return null
    return 'thread' in (properties as Record<string, unknown>) ? '/thread' : null
}

/**
 * The channel version a new post creates, with the replies written as a thread. A profile that
 * takes no thread keeps the projection it already had.
 */
export function withThreadMessages(
    profile: unknown,
    content: Readonly<Record<string, unknown>>,
    thread: readonly { readonly text: string }[]
): Record<string, unknown> {
    const path = profileThreadPath(profile)
    if (path === null || thread.length === 0) return { ...content }
    return { ...content, [path.slice(1)]: thread.map(message => ({ text: message.text })) }
}

/**
 * The replies a target document carries, as the composition stores them. The split writes them
 * into the document, so reading the document is what keeps the create payload, the autosaved
 * draft and the editor saying the same thing (QA N2).
 */
export function documentThreadMessages(
    document: unknown
): readonly PublicationThreadMessageDraft[] {
    if (typeof document !== 'object' || document === null) return []
    const thread = (document as { thread?: unknown }).thread
    if (!Array.isArray(thread)) return []
    return thread.flatMap(message =>
        typeof message === 'object' &&
        message !== null &&
        typeof (message as { text?: unknown }).text === 'string'
            ? [{ text: (message as { text: string }).text }]
            : []
    )
}
