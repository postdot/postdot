import {
    assistantDisplayToolNames,
    type AssistantApprovalSnapshot,
    type AssistantBlock,
} from '@postdot/core'

interface ToolCallView {
    readonly id: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
}

export interface EntryView {
    readonly id: string
    readonly role: 'user' | 'assistant' | 'tool'
    readonly text: string
    readonly toolCalls?: readonly ToolCallView[]
    readonly toolCallId?: string
    readonly isError?: boolean
    readonly block?: AssistantBlock
    readonly choiceEntryId?: string
}

type TranscriptRow = { readonly entry: EntryView } | { readonly call: ToolCallView; count: number }

export function assistantTranscriptRows(entries: readonly EntryView[]): TranscriptRow[] {
    const rows: TranscriptRow[] = []
    for (const entry of entries) {
        if (entry.role === 'assistant' && !entry.block) {
            for (const call of entry.toolCalls ?? []) {
                if (assistantDisplayToolNames.some(name => name === call.name)) continue
                const last = rows.at(-1)
                if (last && 'call' in last && last.call.name === call.name) last.count++
                else rows.push({ call, count: 1 })
            }
            if (entry.text === '') continue
        }
        if (entry.role === 'tool' && !entry.block && !entry.isError) continue
        rows.push({ entry })
    }
    return rows
}

interface ApprovalView {
    readonly callId: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
    /** Server-captured details the card renders and execution re-verifies (ADR-105). */
    readonly snapshot?: AssistantApprovalSnapshot
}

export interface AssistantUsage {
    readonly input: number
    readonly output: number
    readonly total: number
    readonly contextTokens: number | null
    readonly contextWindow: number | null
    readonly compactedAt: number | null
}

export interface Frame {
    readonly usage?: AssistantUsage
    readonly entries?: readonly EntryView[]
    readonly partial?: { readonly reset: boolean; readonly append: string }
    readonly running?: boolean
    readonly approvals?: readonly ApprovalView[]
    readonly failure?: string | null
}

export interface PanelState {
    readonly usage?: AssistantUsage
    readonly entries: readonly EntryView[]
    readonly partial: string
    readonly running: boolean
    readonly approvals: readonly ApprovalView[]
    readonly failure: string | null
}

export const emptyState: PanelState = {
    entries: [],
    partial: '',
    running: false,
    approvals: [],
    failure: null,
}

export function applyFrame(state: PanelState, frame: Frame): PanelState {
    const usage = frame.usage ?? state.usage
    return {
        ...(usage ? { usage } : {}),
        entries:
            frame.entries === undefined
                ? state.entries
                : [
                      ...new Map(
                          [...state.entries, ...frame.entries].map(entry => [entry.id, entry])
                      ).values(),
                  ].toSorted((left, right) => Number(left.id) - Number(right.id)),
        partial:
            frame.partial === undefined
                ? state.partial
                : frame.partial.reset
                  ? frame.partial.append
                  : state.partial + frame.partial.append,
        running: frame.running ?? state.running,
        approvals: frame.approvals ?? state.approvals,
        failure: frame.failure === undefined ? state.failure : frame.failure,
    }
}
