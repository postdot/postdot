/**
 * Shared Assistant conversations as the API contract prints them
 * (apps/api assistant shared routes): a conversation lives in one project,
 * answers arrive as committed messages behind a durable cursor, and a live
 * turn is read by polling status plus history. The live event stream is a
 * Studio-only read, so the phone polls exactly as the Studio fallback does.
 * Shapes mirror the shared route schemas field for field.
 */

export type SharedConversationScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'channel'; readonly projectId: string; readonly channelId: string }
    | { readonly kind: 'cross_project'; readonly projectIds: readonly string[] }
    | { readonly kind: 'private' }

export interface SharedConversationListItem {
    readonly id: string
    readonly title: string
    readonly createdByName: string
    readonly model: string
    readonly revision: number
    readonly state: 'active' | 'archived'
    readonly scope: SharedConversationScope
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastActivityAt: number
    readonly archivedAt: number | null
    readonly joined: boolean
}

export interface SharedConversation extends SharedConversationListItem {
    readonly connectionId: string
    readonly reasoningLevel: string | null
    readonly permissions: {
        readonly write: boolean
        readonly approve: boolean
        readonly manage: boolean
        readonly restore: boolean
        readonly delete: boolean
    }
}

export interface SharedMessage {
    readonly position: number
    readonly id: string
    readonly role: 'user' | 'assistant'
    readonly content: string
    /** Rich display blocks validated server-side; absent on plain answers. */
    readonly blocks?: readonly unknown[]
    readonly createdAt: number
    readonly author: {
        readonly userId: string | null
        readonly name: string
    } | null
    readonly replyToMessageId: string | null
    readonly incomplete: boolean
    readonly needsReview: boolean
}

export interface SharedTurnAuthor {
    readonly position: number
    readonly authorId: string | null
    readonly authorName: string
}

export interface SharedApprovalCard {
    readonly position: number
    readonly callId: string
    readonly tool: string
    readonly expiresAt: number
    readonly keyAuthored: boolean
    readonly snapshot: string | null
}

export interface SharedTurnStatus {
    readonly running: SharedTurnAuthor | null
    readonly queued: readonly SharedTurnAuthor[]
    readonly approvals: readonly SharedApprovalCard[]
    readonly cursor: number
}

/**
 * Why the Assistant surface cannot open, in the person's terms: shared
 * conversations are a Labs switch away, or no assistant model is
 * configured on this installation yet. Anything else is a generic load
 * failure the caller already knows how to show.
 */
export type AssistantBlockKind = 'shared_off' | 'not_configured'

export function assistantBlockKind(error: unknown): AssistantBlockKind | null {
    if (typeof error !== 'object' || error === null) return null
    const record = error as { readonly status?: unknown; readonly code?: unknown }
    if (record.code === 'labs_feature_disabled') return 'shared_off'
    if (record.status === 503) return 'not_configured'
    return null
}

/**
 * Merge a polled history page into what is on screen, by message id: a turn's
 * question and answer share one position, so a position-keyed map would keep
 * only the last of them.
 */
export function mergeSharedMessages(
    current: readonly SharedMessage[],
    incoming: readonly SharedMessage[]
): readonly SharedMessage[] {
    if (incoming.length === 0) return current
    const byId = new Map(current.map(message => [message.id, message]))
    for (const message of incoming) byId.set(message.id, message)
    return [...byId.values()].sort((a, b) => a.position - b.position)
}

/** The cursor the next history poll asks after: the last committed position. */
export function historyCursor(messages: readonly SharedMessage[], fallback: number): number {
    return messages.at(-1)?.position ?? fallback
}

/** Whether an answer is running or waiting in the queue right now. */
export function turnIsBusy(status: SharedTurnStatus | null | undefined): boolean {
    return (
        status !== null &&
        status !== undefined &&
        (status.running !== null || status.queued.length > 0)
    )
}

/** The turn position a Stop press acts on: the running turn, else the queue head. */
export function stopPosition(status: SharedTurnStatus | null | undefined): number | null {
    if (status === null || status === undefined) return null
    return status.running?.position ?? status.queued[0]?.position ?? null
}

/** Approval cards parked on a turn, waiting for their author in Studio. */
export function waitingApprovals(
    status: SharedTurnStatus | null | undefined
): readonly SharedApprovalCard[] {
    return status?.approvals ?? []
}

/** The display name over one message: its author, or the Assistant itself. */
export function messageAuthorLabel(message: SharedMessage, assistantLabel: string): string {
    return message.role === 'assistant' ? assistantLabel : (message.author?.name ?? '')
}
