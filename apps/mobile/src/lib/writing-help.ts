import type {
    ComposerAssistAltTextProposal,
    ComposerAssistAltTextRequest,
    ComposerAssistProposal,
    ComposerAssistRequest,
} from '@postdot/core'

import { MobileApiError, sharedJson, type SharedConnection } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** A model takes its time; past this it is not coming. */
const PATIENCE_MS = 90_000

/**
 * Whether the assistant helps this person write. An installation without a
 * model, or an older one, answers in many ways: they all mean no.
 */
export async function writingHelpOffered(connection: SharedConnection): Promise<boolean> {
    try {
        const status = (await sharedJson(connection, '/api/assistant/composer-assist/status', {
            method: 'GET',
        })) as { readonly available?: unknown; readonly optedOut?: unknown } | null
        return status?.available === true && status.optedOut !== true
    } catch (caught) {
        if (caught instanceof MobileApiError && [401, 403, 404].includes(caught.status))
            return false
        throw caught
    }
}

const PREFERENCE = '/api/assistant/composer-assist/preference'

/** Whether this person wants help to write, or null where nobody may say. */
export async function readWritingHelpChoice(connection: SharedConnection): Promise<boolean | null> {
    try {
        const status = (await sharedJson(connection, '/api/assistant/composer-assist/status', {
            method: 'GET',
        })) as { readonly optedOut?: unknown } | null
        return status?.optedOut !== true
    } catch (caught) {
        if (caught instanceof MobileApiError && [401, 403, 404].includes(caught.status)) return null
        throw caught
    }
}

export async function setWritingHelpChoice(connection: SharedConnection, wanted: boolean) {
    await sharedJson(connection, PREFERENCE, { method: 'PUT', body: { optedOut: !wanted } })
}

/** Asks for another wording. Nothing changes until the person takes it. */
export async function askForWording(
    connection: SharedConnection,
    request: ComposerAssistRequest
): Promise<ComposerAssistProposal> {
    return (await sharedJson(
        connection,
        '/api/assistant/composer-assist',
        { method: 'POST', body: request },
        PATIENCE_MS
    )) as ComposerAssistProposal
}

/** Asks for alt text for an uploaded image. The person reviews it in place. */
export async function askForAltText(
    connection: SharedConnection,
    request: ComposerAssistAltTextRequest
): Promise<ComposerAssistAltTextProposal> {
    return (await sharedJson(
        connection,
        '/api/assistant/composer-assist/alt-text',
        { method: 'POST', body: request },
        PATIENCE_MS
    )) as ComposerAssistAltTextProposal
}

export type InboxTriageCategory = 'question' | 'praise' | 'feedback' | 'issue' | 'spam'

export type InboxTriagePriority = 'high' | 'normal' | 'low'

export interface InboxTriageResult {
    readonly category: InboxTriageCategory
    readonly priority: InboxTriagePriority
    readonly needsReply: boolean
    readonly summary: string
}

const TRIAGE_CATEGORIES = new Set<string>(['question', 'praise', 'feedback', 'issue', 'spam'])
const TRIAGE_PRIORITIES = new Set<string>(['high', 'normal', 'low'])

/** Classifies a comment (category, priority, summary) without writing a reply. */
export async function triageComment(
    connection: SharedConnection,
    projectId: string,
    comment: { readonly id: string; readonly publicationId: string }
): Promise<InboxTriageResult> {
    const answer = (await sharedJson(
        connection,
        `/api/projects/${encodeURIComponent(projectId)}/inbox/assist`,
        {
            method: 'POST',
            body: {
                commentId: comment.id,
                publicationId: comment.publicationId,
                mode: 'triage',
            },
        },
        PATIENCE_MS
    )) as {
        readonly category?: unknown
        readonly priority?: unknown
        readonly needsReply?: unknown
        readonly summary?: unknown
    } | null
    if (
        answer === null ||
        typeof answer.category !== 'string' ||
        !TRIAGE_CATEGORIES.has(answer.category) ||
        typeof answer.priority !== 'string' ||
        !TRIAGE_PRIORITIES.has(answer.priority) ||
        typeof answer.needsReply !== 'boolean' ||
        typeof answer.summary !== 'string'
    ) {
        throw new MobileApiError(502, 'invalid_triage', '')
    }
    return {
        category: answer.category as InboxTriageCategory,
        priority: answer.priority as InboxTriagePriority,
        needsReply: answer.needsReply,
        summary: answer.summary.trim(),
    }
}

/** A reply to a comment, to be read and changed before it is sent. */
export async function draftReply(
    connection: SharedConnection,
    projectId: string,
    comment: { readonly id: string; readonly publicationId: string }
): Promise<string> {
    const answer = (await sharedJson(
        connection,
        `/api/projects/${encodeURIComponent(projectId)}/inbox/assist`,
        {
            method: 'POST',
            body: {
                commentId: comment.id,
                publicationId: comment.publicationId,
                mode: 'draft_reply',
            },
        },
        PATIENCE_MS
    )) as { readonly reply?: string | null } | null
    const reply = answer?.reply?.trim() ?? ''
    if (reply === '') throw new MobileApiError(502, 'empty_reply', '')
    return reply
}

/** Why the assistant did not answer, in the words Studio uses. */
export function helpFailure(error: unknown, fallback: StudioMessageKey): StudioMessageKey {
    if (error instanceof MobileApiError) {
        if (error.status === 429 || error.code === 'assistant_budget_exceeded')
            return studioKey('inbox_assist_budget_message')
        if (error.code === 'assistant_unavailable')
            return studioKey('inbox_assist_unavailable_message')
    }
    return fallback
}

/** The text with the proposal in place of the part it was asked for. */
export function withWording(
    text: string,
    selection: { readonly start: number; readonly end: number } | null,
    wording: string
): string {
    return selection === null
        ? wording
        : text.slice(0, selection.start) + wording + text.slice(selection.end)
}
