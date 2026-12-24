/**
 * Shared Assistant conversations as the API contract prints them
 * (apps/api assistant shared routes): a conversation lives in one project,
 * answers arrive as committed messages behind a durable cursor, and a live
 * turn is read from the event stream with polling as the fallback.
 * Shapes mirror the shared route schemas field for field.
 */

import { assistantPersonToken } from '@postdot/core'

import type { MessageKey } from './i18n'
import { studioKey, type StudioMessageKey } from './studio-messages'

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

/**
 * The words for each tool the shared Assistant parks for approval, matching
 * Studio's labels. A tool without a label cannot be decided on the phone, so
 * the card invites a decline instead of guessing what the call would do.
 */
const approvalActionKeys: Readonly<Record<string, MessageKey>> = {
    create_draft: 'assistant_action_create_draft',
    attach_media: 'assistant_action_attach_media',
    schedule_publications: 'assistant_action_schedule_publications',
    cancel_publications: 'assistant_action_cancel_publications',
    cancel_post: 'assistant_action_cancel_post',
    duplicate_post: 'assistant_action_duplicate_post',
    delete_post: 'assistant_action_delete_post',
    restore_post: 'assistant_action_restore_post',
    mark_published: 'assistant_action_mark_published',
    retry_failed: 'assistant_action_retry_failed',
    delete_draft: 'assistant_action_delete_draft',
    set_publication_recurrence: 'publication_recurrence_title',
    create_tag: 'assistant_action_create_tag_label',
    rename_tag: 'assistant_action_rename_tag_label',
    archive_tag: 'assistant_action_archive_tag_label',
    assign_tags: 'assistant_action_assign_tags_label',
    create_channel_set: 'assistant_action_create_channel_set_label',
    rename_channel_set: 'assistant_action_rename_channel_set_label',
    delete_channel_set: 'assistant_action_delete_channel_set_label',
    create_signature: 'assistant_action_create_signature_label',
    edit_signature: 'assistant_action_edit_signature_label',
    delete_signature: 'assistant_action_delete_signature_label',
    edit_design: 'assistant_action_edit_design_label',
    export_design: 'assistant_action_export_design_label',
    list_approval_requests: 'assistant_action_approval_requests_list',
    submit_for_approval: 'assistant_action_submit_for_approval',
    approve_publication_request: 'assistant_action_approve_publication_request',
    reject_publication_request: 'assistant_action_reject_publication_request',
    list_review_links: 'assistant_action_list_review_links',
    create_review_link: 'assistant_action_create_review_link',
    revoke_review_link: 'assistant_action_revoke_review_link',
    propose_guideline: 'guideline_action',
}

/** The tools named with a word Studio already shows elsewhere. */
const approvalStudioKeys: Readonly<Record<string, StudioMessageKey>> = {
    restore_publications: studioKey('publication_restore'),
}

export function approvalStudioKey(tool: string): StudioMessageKey | null {
    return approvalStudioKeys[tool] ?? null
}

export function approvalActionKey(tool: string): MessageKey | null {
    return approvalActionKeys[tool] ?? null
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
            title: typeof row.title === 'string' ? row.title : null,
            channelName: row.channelName,
            state: typeof row.state === 'string' ? row.state : '',
            scheduledAt: typeof row.scheduledAt === 'number' ? row.scheduledAt : null,
        })
    }
    const post = typeof record.post === 'object' && record.post !== null ? record.post : null
    const summaryLines = Array.isArray(record.summaryLines)
        ? record.summaryLines.filter((line): line is string => typeof line === 'string').slice(0, 6)
        : []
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
