/**
 * Shared Assistant conversations as the API contract prints them
 * (apps/api assistant shared routes): a conversation lives in one project,
 * answers arrive as committed messages behind a durable cursor, and a live
 * turn is read from the event stream with polling as the fallback.
 * Shapes mirror the shared route schemas field for field.
 */

import { assistantPersonToken, type AssistantGenerationSnapshot } from '@postdot/core'
import { isPermissionFamily, type PermissionFamily } from '@postdot/core/assistant-permissions'

import type { MessageKey } from './i18n'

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
    // The server's own 503 carries `unavailable`. A bare 503 is also what the
    // transport reports when nobody answered, which says nothing about the
    // installation's configuration.
    if (record.status === 503 && record.code === 'unavailable') return 'not_configured'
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
    const byId = new Map(current.map(message => [message.id, message]))
    const fresh = incoming.filter(
        message => JSON.stringify(byId.get(message.id)) !== JSON.stringify(message)
    )
    if (fresh.length === 0) return current
    for (const message of fresh) byId.set(message.id, message)
    return [...byId.values()].sort(
        (a, b) => a.position - b.position || (a.role === b.role ? 0 : a.role === 'user' ? -1 : 1)
    )
}

/**
 * The cursor the next history poll asks after. A question and its answer share one position, so
 * the last one is always read again: its answer comes, or grows, under the same number.
 */
export function historyCursor(messages: readonly SharedMessage[], fallback: number): number {
    const last = messages.at(-1)
    return last === undefined ? fallback : Math.max(0, last.position - 1)
}

/** The question nothing answers any more: its turn ended without a word. */
export function unanswered(
    messages: readonly SharedMessage[],
    status: SharedTurnStatus | null
): SharedMessage | null {
    const last = messages.at(-1)
    return status !== null &&
        !turnIsBusy(status) &&
        last?.role === 'user' &&
        waitingApprovals(status).length === 0
        ? last
        : null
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

export interface SharedApprovalView {
    readonly projectName: string
    readonly timeZone: string
    readonly otherProject: boolean
    readonly postTitle: string | null
    readonly draftTitle: string | null
    readonly targets: readonly {
        readonly id: string
        readonly title: string | null
        /** The first words of the post, under its title or in its place. */
        readonly excerpt: string | null
        readonly channelName: string
        readonly state: string
        readonly scheduledAt: number | null
    }[]
    readonly targetsTruncated: boolean
    readonly scheduledAt: number | null
    readonly url: string | null
    readonly summaryLines: readonly string[]
    readonly exceedCadence: boolean
    readonly publishedCopies: boolean
    /** What a picture or a video would be made from. Null for any other action. */
    readonly generation: AssistantGenerationSnapshot | null
    /** The answer may be remembered for this kind of action, in this project. */
    readonly remember: PermissionFamily | null
}

function readGeneration(value: unknown): AssistantGenerationSnapshot | null {
    if (typeof value !== 'object' || value === null) return null
    const { prompt, model, video, estimatedCost } = value as Record<string, unknown>
    if (typeof prompt !== 'string' || prompt === '') return null
    const { seconds, aspectRatio } = (video ?? {}) as Record<string, unknown>
    return {
        prompt,
        model: typeof model === 'string' ? model : null,
        ...(typeof seconds === 'number' && typeof aspectRatio === 'string'
            ? { video: { seconds, aspectRatio } }
            : {}),
        ...(typeof estimatedCost === 'number' ? { estimatedCost } : {}),
    }
}

/**
 * The pinned card the server captured before parking a call. A missing,
 * truncated or hand-edited snapshot yields null: the card then offers a
 * decline only, because approving what nobody can read is not a decision.
 */
export function readSharedApproval(snapshot: string | null): SharedApprovalView | null {
    if (snapshot === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(snapshot)
    } catch {
        return null
    }
    if (typeof parsed !== 'object' || parsed === null) return null
    const display = (parsed as { readonly display?: unknown }).display
    if (typeof display !== 'object' || display === null) return null
    const record = display as Record<string, unknown>
    const project = record.project
    if (typeof project !== 'object' || project === null) return null
    const projectRecord = project as Record<string, unknown>
    const projectName = typeof projectRecord.name === 'string' ? projectRecord.name : ''
    if (projectName.length === 0) return null
    const targets = Array.isArray(record.targets) ? record.targets : []
    const rows: {
        id: string
        title: string | null
        excerpt: string | null
        channelName: string
        state: string
        scheduledAt: number | null
    }[] = []
    for (const target of targets.slice(0, 20)) {
        if (typeof target !== 'object' || target === null) continue
        const row = target as Record<string, unknown>
        if (typeof row.id !== 'string' || typeof row.channelName !== 'string') continue
        rows.push({
            id: row.id,
            title: typeof row.title === 'string' && row.title !== '' ? row.title : null,
            excerpt: typeof row.excerpt === 'string' && row.excerpt !== '' ? row.excerpt : null,
            channelName: row.channelName,
            state: typeof row.state === 'string' ? row.state : '',
            scheduledAt: typeof row.scheduledAt === 'number' ? row.scheduledAt : null,
        })
    }
    const post = typeof record.post === 'object' && record.post !== null ? record.post : null
    // An action in a browser: what it does, the control it presses, the site it is on.
    const browser = (record.browserSubmit ?? {}) as Record<string, unknown>
    const summaryLines = [
        browser.summary,
        browser.targetLabel,
        browser.origin,
        ...(Array.isArray(record.summaryLines) ? record.summaryLines : []),
    ]
        .filter((line): line is string => typeof line === 'string' && line !== '')
        .slice(0, 6)
    return {
        projectName,
        timeZone: typeof projectRecord.timeZone === 'string' ? projectRecord.timeZone : 'UTC',
        otherProject: record.crossProject === true,
        postTitle:
            post !== null && typeof (post as Record<string, unknown>).title === 'string'
                ? ((post as Record<string, unknown>).title as string)
                : null,
        draftTitle: typeof record.draftTitle === 'string' ? record.draftTitle : null,
        targets: rows,
        targetsTruncated: record.targetsTruncated === true,
        scheduledAt: typeof record.scheduledAt === 'number' ? record.scheduledAt : null,
        url: typeof record.url === 'string' ? record.url : null,
        summaryLines,
        exceedCadence: record.exceedCadence === true,
        publishedCopies: rows.some(row => row.state === 'published'),
        generation: readGeneration(record.generation),
        remember: isPermissionFamily(record.remember) ? record.remember : null,
    }
}

const stateKeys: Readonly<Record<string, MessageKey>> = {
    draft: 'publication_state_draft',
    scheduled: 'publication_state_queued',
    ready: 'publication_state_ready',
    publishing: 'publication_state_publishing',
    published: 'publication_state_published',
    failed: 'publication_state_failed',
    ambiguous: 'publication_state_needs_review',
    cancelled: 'publication_state_cancelled',
}

/** The catalog word for a publication state, when the phone knows it. */
export function publicationStateKey(state: string): MessageKey | null {
    return stateKeys[state] ?? null
}

/** Fill the `{name}`-style placeholders a copied Studio string carries. */
export function fillPlaceholders(text: string, values: Readonly<Record<string, string>>): string {
    return text.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match)
}

/**
 * Replace the readable `@Name` a mention picker inserted with the server
 * token the message must carry. The composer stays editable text; the token
 * only exists at send time, so nobody sees `@[name](person:id)` while typing.
 */
export function applyMentionTokens(text: string, people: readonly SharedPersonReference[]): string {
    let result = text
    for (const person of [...people].sort((left, right) => right.name.length - left.name.length)) {
        const readable = `@${person.name}`
        if (!result.includes(readable)) continue
        result = result.replaceAll(readable, assistantPersonToken(person))
    }
    return result
}

/** A person the caller may mention in one conversation. */
export interface SharedPersonReference {
    readonly id: string
    readonly name: string
}
