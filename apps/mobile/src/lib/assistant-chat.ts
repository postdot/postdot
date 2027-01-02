import {
    assistantReferenceToken,
    type AssistantApprovalSnapshot,
    type AssistantMemoryDecision,
    type AssistantReference,
} from '@postdot/core'
import type { PanelState } from '@postdot/core/assistant-conversation'
import type {
    AssistantPickerConnection,
    AssistantReasoningLevel,
} from '@postdot/core/assistant-models'
import type { BotChoice } from '@postdot/core/bots'

import { MobileApiError, sharedJson, type SharedConnection } from './api'
import type { SharedApprovalCard } from './assistant'
import { studioKey } from './studio-messages'

export function chatFailure(caught: unknown) {
    if (!(caught instanceof MobileApiError) || caught.status !== 429)
        return studioKey('assistant_send_failed')
    return caught.code === 'assistant_budget_exceeded'
        ? studioKey('inbox_assist_budget_message')
        : studioKey('assistant_busy')
}

/**
 * The person's own conversations with the assistant: the same ones as in Studio. They belong to
 * an account, so the server reads them to a signed-in session and never to an API key.
 */
export interface ChatStatus {
    readonly enabled: boolean
    readonly reason?: string
    readonly defaultConnectionId?: string
    readonly model?: string
    readonly connections?: readonly AssistantPickerConnection[]
    /** The assistant has a browser of its own to publish with. */
    readonly browserEnabled?: boolean
    /** Present when dictation is set up. */
    readonly transcription?: { readonly maxSeconds: number }
}

export interface Conversation {
    readonly id: string
    readonly title: string
    readonly connectionId?: string
    readonly model: string
    readonly reasoningLevel?: AssistantReasoningLevel | null
    /** The project of the newest message. */
    readonly projectId?: string | null
    readonly updatedAt: number
    readonly pinned: number
    readonly pending: number
}

export interface FoundConversation {
    readonly id: string
    readonly title: string
    /** The message the words were found in, when it is not the title. */
    readonly messageId: string | null
    readonly snippet: string | null
}

export interface ModelChoice {
    readonly connectionId: string
    readonly model: string
    /** Null leaves it to the model. */
    readonly reasoningLevel?: AssistantReasoningLevel | null
}

export function chatModel(
    status: ChatStatus | undefined,
    conversation: Conversation | null,
    choice: ModelChoice | null
) {
    const standard: ModelChoice | null =
        status?.model === undefined
            ? null
            : {
                  connectionId: status.defaultConnectionId ?? '',
                  model: status.model,
              }
    const model: ModelChoice | null =
        conversation === null
            ? (choice ?? standard)
            : {
                  connectionId: conversation.connectionId ?? '',
                  model: conversation.model,
                  reasoningLevel: conversation.reasoningLevel ?? null,
              }
    const provider = status?.connections?.find(
        ({ id, models }) =>
            (!model?.connectionId || id === model.connectionId) &&
            models.some(item => item.id === model?.model)
    )
    // The picker can hold a choice before the first message creates a conversation.
    const gone =
        (conversation !== null || choice !== null) && status !== undefined && provider === undefined
    return { standard, model, provider, gone }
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

/** What was said in the shared conversations the person can open. */
export async function findSharedConversations(
    connection: SharedConnection,
    words: string
): Promise<readonly FoundConversation[]> {
    const path = `${BASE}/shared/search?q=${encodeURIComponent(words)}`
    const read = await sharedJson(connection, path, { method: 'GET' })
    return (read as { readonly results: readonly FoundConversation[] }).results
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

export type ChatSendSource = 'draft' | 'retry' | { readonly choiceEntryId: string }

export function shouldClearChatDraft(source: ChatSendSource, draft: string, current: string) {
    return source === 'draft' && draft === current
}

export function sendMessage(
    connection: SharedConnection,
    id: string,
    message: {
        readonly text: string
        readonly projectId: string
        /** The answer whose choices this picks from. */
        readonly choiceEntryId?: string
        /** The design open in the image editor, which the message is about. */
        readonly designId?: string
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
    allow: boolean,
    /** What was changed on a memory before keeping it. */
    edits: AssistantMemoryDecision = {},
    /** Also stops asking for this kind of action in the project. */
    remember = false,
    /** The bot as it is on its card, with what the person changed. */
    bot?: BotChoice
) =>
    sharedJson(connection, `${BASE}/approvals?conversationId=${encodeURIComponent(id)}`, {
        method: 'POST',
        body: {
            callId,
            allow,
            ...edits,
            ...(remember ? { remember } : {}),
            ...(bot === undefined ? {} : { bot }),
        },
    })

export const undoMemory = (
    connection: SharedConnection,
    id: string,
    callId: string,
    entryId: string
) =>
    sharedJson(connection, `${BASE}/memory-undo?conversationId=${encodeURIComponent(id)}`, {
        method: 'POST',
        body: { callId, entryId },
    })

/** What is attached goes before the words, written the way Studio writes it. */
export const messageWith = (attached: readonly AssistantReference[], words: string): string =>
    [attached.map(assistantReferenceToken).join(' '), words.trim()]
        .filter(part => part !== '')
        .join('\n')

/**
 * Where the cursor stands after an edit, read from the words alone: a keyboard says where it is
 * before or after it says what it wrote, and not always.
 */
export function editedAt(before: string, after: string): number {
    const shorter = Math.min(before.length, after.length)
    let start = 0
    while (start < shorter && before[start] === after[start]) start += 1
    let end = 0
    while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end += 1
    return after.length - end
}

/** What is typed after an `@` that begins a word, up to the cursor. */
export function mentionQuery(draft: string, cursor: number): string | null {
    const found = /(?:^|\s)@([^\s@][^\n@]{0,39}|)$/u.exec(draft.slice(0, cursor))
    return found?.[1] ?? null
}

/** A mention reads as `@its name` in the field; a line break in a name would cut it. */
export const mentionText = ({ title }: Pick<AssistantReference, 'title'>) =>
    `@${title.replace(/\s+/gu, ' ').trim()}`

/** Puts a mention where its `@` was being typed, and says where the cursor goes. */
export function withMention(
    draft: string,
    cursor: number,
    reference: AssistantReference
): { readonly draft: string; readonly cursor: number } {
    const query = mentionQuery(draft, cursor)
    const start = query === null ? cursor : cursor - query.length - 1
    const written = `${mentionText(reference)} `
    return {
        draft: draft.slice(0, start) + written + draft.slice(cursor).trimStart(),
        cursor: start + written.length,
    }
}

/** The draft cut where its mentions are. One whose name was changed is plain words again. */
export function mentionParts(
    draft: string,
    mentions: readonly AssistantReference[]
): readonly { readonly text: string; readonly reference?: AssistantReference }[] {
    const named = [...mentions].sort((a, b) => b.title.length - a.title.length)
    const parts: { text: string; reference?: AssistantReference }[] = []
    let words = ''
    for (let at = 0; at < draft.length;) {
        const reference =
            draft[at] === '@'
                ? named.find(item => draft.startsWith(mentionText(item), at))
                : undefined
        if (reference === undefined) {
            words += draft[at]
            at += 1
            continue
        }
        if (words !== '') parts.push({ text: words })
        words = ''
        const text = mentionText(reference)
        parts.push({ text, reference })
        at += text.length
    }
    return words === '' ? parts : [...parts, { text: words }]
}

/** The draft as it is sent, each mention written the way Studio writes it. */
export const draftWithMentions = (draft: string, mentions: readonly AssistantReference[]): string =>
    mentionParts(draft, mentions)
        .map(({ text, reference }) =>
            reference === undefined ? text : assistantReferenceToken(reference)
        )
        .join('')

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
