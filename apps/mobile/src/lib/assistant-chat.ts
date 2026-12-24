import {
    assistantReferenceToken,
    type AssistantApprovalSnapshot,
    type AssistantReference,
} from '@postdot/core'
import type { PanelState } from '@postdot/core/assistant-conversation'

import { sharedJson, type AssistantModelChoices, type SharedConnection } from './api'
import type { SharedApprovalCard } from './assistant'

/**
 * The person's own conversations with the assistant: the same ones as in Studio. They belong to
 * an account, so the server reads them to a signed-in session and never to an API key.
 */
export interface ChatStatus {
    readonly enabled: boolean
    readonly reason?: string
    readonly defaultConnectionId?: string
    readonly model?: string
    readonly connections?: AssistantModelChoices
    /** Present when dictation is set up. */
    readonly transcription?: { readonly maxSeconds: number }
}

export interface Conversation {
    readonly id: string
    readonly title: string
    readonly connectionId?: string
    readonly model: string
    readonly updatedAt: number
    readonly pinned: number
    readonly pending: number
}

export interface FoundConversation {
    readonly id: string
    readonly title: string
    readonly snippet: string | null
}

export interface ModelChoice {
    readonly connectionId: string
    readonly model: string
}

const BASE = '/api/assistant'
const of = (id: string) => `${BASE}/conversations/${encodeURIComponent(id)}`

export const readChatStatus = (connection: SharedConnection) =>
    sharedJson(connection, BASE, { method: 'GET' }) as Promise<ChatStatus>

export async function listConversations(
    connection: SharedConnection
): Promise<readonly Conversation[]> {
    const read = await sharedJson(connection, `${BASE}/conversations`, { method: 'GET' })
    return (read as { readonly conversations: readonly Conversation[] }).conversations
}

export async function findConversations(
    connection: SharedConnection,
    words: string
): Promise<readonly FoundConversation[]> {
    const path = `${BASE}/search?q=${encodeURIComponent(words)}`
    const read = await sharedJson(connection, path, { method: 'GET' })
    return (read as { readonly conversations: readonly FoundConversation[] }).conversations
}

export const createConversation = (connection: SharedConnection, choice: ModelChoice | null) =>
    sharedJson(connection, `${BASE}/conversations`, {
        method: 'POST',
        body: choice ?? {},
    }) as Promise<Conversation>

export const changeConversation = (
    connection: SharedConnection,
    id: string,
    values: Partial<ModelChoice> & { readonly title?: string; readonly pinned?: boolean }
) => sharedJson(connection, of(id), { method: 'PATCH', body: values })

export const deleteConversation = (connection: SharedConnection, id: string) =>
    sharedJson(connection, of(id), { method: 'DELETE' })

export function sendMessage(
    connection: SharedConnection,
    id: string,
    message: {
        readonly text: string
        readonly projectId: string
        /** The answer whose choices this picks from. */
        readonly choiceEntryId?: string
    }
) {
    const path = `${BASE}/messages?conversationId=${encodeURIComponent(id)}`
    return sharedJson(connection, path, { method: 'POST', body: message })
}

export const stopAnswer = (connection: SharedConnection, id: string) =>
    sharedJson(connection, `${BASE}/stop?conversationId=${encodeURIComponent(id)}`, {
        method: 'POST',
        body: {},
    })

export const decideAction = (
    connection: SharedConnection,
    id: string,
    callId: string,
    allow: boolean
) =>
    sharedJson(connection, `${BASE}/approvals?conversationId=${encodeURIComponent(id)}`, {
        method: 'POST',
        body: { callId, allow },
    })

/** What is attached goes before the words, written the way Studio writes it. */
export const messageWith = (attached: readonly AssistantReference[], words: string): string =>
    [attached.map(assistantReferenceToken).join(' '), words.trim()]
        .filter(part => part !== '')
        .join('\n')

/** An action that waits, for the card shared conversations already use. */
export const approvalCard = (approval: PanelState['approvals'][number]): SharedApprovalCard => ({
    position: 0,
    callId: approval.callId,
    tool: approval.name,
    expiresAt: 0,
    keyAuthored: false,
    snapshot:
        approval.snapshot === undefined
            ? null
            : JSON.stringify({ display: approval.snapshot as AssistantApprovalSnapshot }),
})

export type HistoryPart = 'pinned' | 'today' | 'week' | 'older'

/** The history as it is shown: pinned first, then by how long ago it was. */
export function historyParts(
    conversations: readonly Conversation[],
    now: Date
): readonly (readonly [HistoryPart, readonly Conversation[]])[] {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const partOf = ({ pinned, updatedAt }: Conversation): HistoryPart => {
        if (pinned !== 0) return 'pinned'
        if (updatedAt >= today) return 'today'
        return updatedAt >= today - 6 * 86_400_000 ? 'week' : 'older'
    }
    return (['pinned', 'today', 'week', 'older'] as const)
        .map(part => [part, conversations.filter(item => partOf(item) === part)] as const)
        .filter(([, items]) => items.length > 0)
}
