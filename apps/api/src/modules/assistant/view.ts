import {
    readAssistantBlock,
    type AssistantApprovalSnapshot,
    type AssistantBlock,
} from '@postdot/core'

/**
 * Turns pi-durable's conversation view into the small frames Studio renders. The view is
 * committed state; a frame carries only what changed since the previous one: new entries,
 * the text appended to the answer being written, and the approval cards.
 */

export interface AssistantToolCallView {
    readonly id: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
}

export interface AssistantEntryView {
    readonly id: string
    readonly role: 'user' | 'assistant' | 'tool'
    readonly text: string
    readonly toolCalls?: readonly AssistantToolCallView[]
    readonly toolCallId?: string
    readonly isError?: boolean
    readonly block?: AssistantBlock
    readonly choiceEntryId?: string
}

export interface AssistantApprovalView {
    readonly callId: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
    readonly snapshot?: AssistantApprovalSnapshot
}

export interface AssistantFrame {
    readonly entries?: readonly AssistantEntryView[]
    readonly partial?: { readonly reset: boolean; readonly append: string }
    readonly running?: boolean
    readonly approvals?: readonly AssistantApprovalView[]
    readonly failure?: string | null
}

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

export function latestAssistantMessageTime(entries: readonly unknown[]): number {
    let timestamp = 0
    for (const entry of entries) {
        if (!isRecord(entry) || !Array.isArray(entry.model)) continue
        const message = entry.model[0]
        if (
            isRecord(message) &&
            (message.role === 'user' || message.role === 'assistant') &&
            typeof message.timestamp === 'number'
        )
            timestamp = Math.max(timestamp, message.timestamp)
    }
    return timestamp
}

/** The context line prepended to a person's message; never shown back to them. */
export const contextPrefix = /^\[Studio context: [^\]]*\]\n/

function textOf(content: unknown): string {
    if (typeof content === 'string') return content
    if (!Array.isArray(content)) return ''
    return content
        .filter(part => isRecord(part) && part.type === 'text' && typeof part.text === 'string')
        .map(part => (part as { text: string }).text)
        .join('')
}

export function renderEntry(entry: {
    readonly id: string
    readonly kind: string
    readonly model?: readonly unknown[]
}): AssistantEntryView | null {
    const message = entry.model?.[0]
    if (!isRecord(message)) return null
    if (message.role === 'user') {
        const text = textOf(message.content).replace(contextPrefix, '')
        const choice = /^\[Studio choice: (\d+)\]\n/.exec(text)
        return {
            id: entry.id,
            role: 'user',
            text: choice ? text.slice(choice[0].length) : text,
            ...(choice?.[1] ? { choiceEntryId: choice[1] } : {}),
        }
    }
    if (message.role === 'assistant') {
        const content = Array.isArray(message.content) ? message.content : []
        const toolCalls = content
            .filter(part => isRecord(part) && part.type === 'toolCall')
            .map(part => {
                const call = part as Json
                return {
                    id: String(call.id),
                    name: String(call.name),
                    arguments: isRecord(call.arguments) ? call.arguments : {},
                }
            })
        return {
            id: entry.id,
            role: 'assistant',
            text: textOf(content).trim(),
            ...(toolCalls.length > 0 ? { toolCalls } : {}),
            ...(message.stopReason === 'error' || message.stopReason === 'aborted'
                ? { isError: true }
                : {}),
        }
    }
    if (message.role === 'toolResult') {
        const details = isRecord(message.details) ? message.details : {}
        const block = readAssistantBlock(details.block)
        const text =
            message.isError === true && typeof details.displayError === 'string'
                ? details.displayError
                : textOf(message.content)
        return {
            ...(block ? { block } : {}),
            id: entry.id,
            role: 'tool',
            text: text.slice(0, 400),
            toolCallId: String(message.toolCallId),
            isError: message.isError === true,
        }
    }
    return null
}

/** Remembers what one stream already sent, so each frame is a difference. */
export class AssistantFrameTracker {
    private readonly sent = new Set<string>()
    private readonly calls = new Map<string, AssistantToolCallView>()
    private partial = ''
    private running: boolean | undefined
    private approvals = ''
    private failure: string | null | undefined

    constructor(private readonly approvalTools: ReadonlySet<string>) {}

    next(
        view: {
            readonly entries: readonly unknown[]
            readonly docs: Json
        },
        snapshots?: ReadonlyMap<string, AssistantApprovalSnapshot>
    ): AssistantFrame | null {
        const frame: {
            entries?: AssistantEntryView[]
            partial?: { reset: boolean; append: string }
            running?: boolean
            approvals?: AssistantApprovalView[]
            failure?: string | null
        } = {}

        const fresh: AssistantEntryView[] = []
        for (const entry of view.entries) {
            if (!isRecord(entry) || (typeof entry.id !== 'string' && typeof entry.id !== 'number'))
                continue
            const id = String(entry.id)
            if (this.sent.has(id)) continue
            this.sent.add(id)
            const rendered = renderEntry({
                id,
                kind: String(entry.kind),
                ...(Array.isArray(entry.model) ? { model: entry.model as unknown[] } : {}),
            })
            if (rendered === null) continue
            for (const call of rendered.toolCalls ?? []) this.calls.set(call.id, call)
            fresh.push(rendered)
        }
        if (fresh.length > 0) frame.entries = fresh

        const live = isRecord(view.docs['pi.live']) ? view.docs['pi.live'] : {}
        const generation = isRecord(live.generation) ? live.generation : {}
        const message = isRecord(generation.message) ? generation.message : {}
        const partial = textOf(message.content)
        if (partial !== this.partial) {
            frame.partial = partial.startsWith(this.partial)
                ? { reset: false, append: partial.slice(this.partial.length) }
                : { reset: true, append: partial }
            this.partial = partial
        }

        const running = live.run !== undefined
        if (running !== this.running) frame.running = this.running = running

        const tools = Array.isArray(live.tools) ? live.tools : []
        const approvals = tools
            .filter(
                slot =>
                    isRecord(slot) &&
                    slot.status === 'sleeping' &&
                    this.approvalTools.has(String(slot.name))
            )
            .map(slot => {
                const callId = String((slot as Json).callId)
                const snapshot = snapshots?.get(callId)
                return {
                    callId,
                    name: String((slot as Json).name),
                    arguments: this.calls.get(callId)?.arguments ?? {},
                    ...(snapshot === undefined ? {} : { snapshot }),
                }
            })
        const approvalsKey = JSON.stringify(approvals)
        if (approvalsKey !== this.approvals) {
            frame.approvals = approvals
            this.approvals = approvalsKey
        }

        const runFailure = isRecord(live.runFailure) ? live.runFailure : undefined
        const failure =
            runFailure === undefined
                ? null
                : [runFailure.reason, runFailure.detail]
                      .filter(part => typeof part === 'string' && part.length > 0)
                      .join(': ')
        if (failure !== this.failure) frame.failure = this.failure = failure

        return Object.keys(frame).length === 0 ? null : frame
    }
}
