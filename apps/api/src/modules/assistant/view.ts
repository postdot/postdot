import {
    displayAssistantReferences,
    isProjectGuidelineSnapshot,
    readAssistantBlock,
    type AssistantApprovalSnapshot,
    type AssistantMemorySnapshot,
    type ProjectGuidelineSnapshot,
    type AssistantBlock,
    type SourcePage,
} from '@postdot/core'
import { readPermissionNote, type PermissionNote } from '@postdot/core/assistant-permissions'

import { studioContextProjectId } from './prompt'
import { reasoningDurationField } from './reasoning-timer'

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

export type AssistantLivePhase = 'thinking' | 'reasoning' | 'tools' | 'answering' | 'approval'

export interface AssistantLiveToolView {
    readonly id: string
    readonly name: string
    readonly status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done'
    readonly isError?: boolean
}

export interface AssistantActivityView {
    readonly phase: AssistantLivePhase
    readonly startedAt: number
    readonly hasReasoning?: boolean
    /** How long the model reasoned, once its reasoning ended; see `reasoningDurationField`. */
    readonly reasoningDurationMs?: number
    readonly tools?: readonly AssistantLiveToolView[]
}

export interface AssistantEntryView {
    readonly id: string
    readonly role: 'user' | 'assistant' | 'tool'
    readonly text: string
    readonly reasoning?: string
    readonly reasoningRedacted?: boolean
    /** The reasoning was cut to `reasoningDisplayLimit` characters for the client. */
    readonly reasoningTruncated?: boolean
    readonly reasoningDurationMs?: number
    readonly toolCalls?: readonly AssistantToolCallView[]
    readonly toolCallId?: string
    readonly isError?: boolean
    readonly block?: AssistantBlock
    /** The permission this action went under, or that its card saved. */
    readonly permission?: PermissionNote
    /** Pages of project sources this answer of a tool showed, as the person may see them now. */
    readonly pages?: readonly SourcePage[]
    readonly choiceEntryId?: string
    /** The project open in Studio when the person sent this message. */
    readonly projectId?: string
}

export interface AssistantApprovalView {
    readonly callId: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
    readonly snapshot?:
        | AssistantApprovalSnapshot
        | AssistantMemorySnapshot
        | ProjectGuidelineSnapshot
}

export interface AssistantFrame {
    readonly entries?: readonly AssistantEntryView[]
    readonly partial?: { readonly reset: boolean; readonly append: string }
    readonly reasoningPartial?: { readonly reset: boolean; readonly append: string }
    readonly running?: boolean
    readonly activity?: AssistantActivityView | null
    /** The server clock when a non-null activity was sent, so clients can correct `startedAt`. */
    readonly serverNow?: number
    readonly approvals?: readonly AssistantApprovalView[]
    readonly failure?: string | null
    readonly usage?: AssistantUsage
}

export interface AssistantUsage {
    readonly input: number
    readonly output: number
    readonly total: number
    readonly contextTokens: number | null
    readonly contextWindow: number | null
    readonly compactedAt: number | null
}

const tokenCount = (value: unknown): number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

export function latestAssistantMessageTime(entries: readonly unknown[]): number {
    let timestamp = 0
    for (const entry of entries) {
        if (!isRecord(entry) || entry.kind === 'pi.compaction' || !Array.isArray(entry.model))
            continue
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
/** The note naming images the model did not get; never shown back to them. */
export const notePrefix = /^\[Studio note: [^\]\n]*\]\n/

function textOf(content: unknown): string {
    if (typeof content === 'string') return content
    if (!Array.isArray(content)) return ''
    return content
        .filter(part => isRecord(part) && part.type === 'text' && typeof part.text === 'string')
        .map(part => (part as { text: string }).text)
        .join('')
}

/**
 * Search accepts only visible text from committed turns. Provider errors, thinking,
 * tool arguments and results, context lines and compaction summaries stay out.
 */
export function assistantIndexedText(entry: unknown): { text: string; timestamp: number } | null {
    if (!isRecord(entry) || !Array.isArray(entry.model)) return null
    const message = entry.model[0]
    if (!isRecord(message) || typeof message.timestamp !== 'number') return null
    if (
        !(entry.kind === 'pi.user' && message.role === 'user') &&
        !(
            entry.kind === 'pi.assistant' &&
            message.role === 'assistant' &&
            message.stopReason !== 'error' &&
            message.stopReason !== 'aborted'
        )
    )
        return null
    const text = textOf(message.content)
        .replace(contextPrefix, '')
        .replace(notePrefix, '')
        .replace(/^\[Studio choice: \d+\]\n/, '')
        .trim()
    return text ? { text: displayAssistantReferences(text), timestamp: message.timestamp } : null
}

function thinkingOf(content: unknown): {
    readonly present: boolean
    readonly text: string
    readonly redacted: boolean
} {
    if (!Array.isArray(content)) return { present: false, text: '', redacted: false }
    let present = false
    let redacted = false
    const chunks: string[] = []
    for (const part of content) {
        if (!isRecord(part) || part.type !== 'thinking') continue
        present = true
        if (part.redacted === true) {
            // pi-ai fills redacted blocks with an English placeholder and keeps the opaque payload
            // in the signature; neither is reasoning the person can read.
            redacted = true
            continue
        }
        if (typeof part.thinking === 'string' && part.thinking.length > 0) {
            chunks.push(part.thinking)
        } else if (
            typeof part.thinkingSignature === 'string' &&
            part.thinkingSignature.startsWith('[')
        ) {
            // OpenRouter reasoning_details may carry summary/text entries without delta.reasoning.
            try {
                const parsed: unknown = JSON.parse(part.thinkingSignature)
                if (Array.isArray(parsed)) {
                    for (const detail of parsed) {
                        if (!isRecord(detail)) continue
                        if (
                            detail.type === 'reasoning.summary' &&
                            typeof detail.summary === 'string' &&
                            detail.summary.length > 0
                        ) {
                            chunks.push(detail.summary)
                        } else if (
                            detail.type === 'reasoning.text' &&
                            typeof detail.text === 'string' &&
                            detail.text.length > 0
                        ) {
                            chunks.push(detail.text)
                        }
                    }
                }
            } catch {
                // Ignore opaque or malformed thinking signatures.
            }
        }
    }
    return { present, text: chunks.join('\n\n'), redacted }
}

/** Committed reasoning sent to the client keeps its first characters, as tool results do. */
export const reasoningDisplayLimit = 4_000

function reasoningDurationOf(message: Json): number | undefined {
    const value = message[reasoningDurationField]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : undefined
}

const isToolSlotStatus = (value: unknown): value is AssistantLiveToolView['status'] =>
    value === 'pending' ||
    value === 'running' ||
    value === 'sleeping' ||
    value === 'waiting' ||
    value === 'done'

export function renderEntry(entry: {
    readonly id: string
    readonly kind: string
    readonly model?: readonly unknown[]
}): AssistantEntryView | null {
    if (entry.kind === 'pi.compaction') return null
    const message = entry.model?.[0]
    if (!isRecord(message)) return null
    if (message.role === 'user') {
        const stored = textOf(message.content)
        const text = stored.replace(contextPrefix, '').replace(notePrefix, '')
        const projectId = studioContextProjectId(stored)
        const choice = /^\[Studio choice: (\d+)\]\n/.exec(text)
        return {
            id: entry.id,
            role: 'user',
            text: choice ? text.slice(choice[0].length) : text,
            ...(choice?.[1] ? { choiceEntryId: choice[1] } : {}),
            ...(projectId === undefined ? {} : { projectId }),
        }
    }
    if (message.role === 'assistant') {
        const content = Array.isArray(message.content) ? message.content : []
        const thinking = thinkingOf(content)
        const fullReasoning = thinking.text.trim()
        const reasoningTruncated = fullReasoning.length > reasoningDisplayLimit
        const reasoning = reasoningTruncated
            ? fullReasoning.slice(0, reasoningDisplayLimit).trimEnd()
            : fullReasoning
        const reasoningDurationMs = thinking.present ? reasoningDurationOf(message) : undefined
        const toolCalls = content
            .filter(
                part =>
                    message.stopReason === 'toolUse' && isRecord(part) && part.type === 'toolCall'
            )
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
            ...(reasoning.length > 0 ? { reasoning } : {}),
            ...(thinking.redacted && reasoning.length === 0 ? { reasoningRedacted: true } : {}),
            ...(reasoningTruncated ? { reasoningTruncated: true } : {}),
            ...(reasoningDurationMs !== undefined ? { reasoningDurationMs } : {}),
            ...(toolCalls.length > 0 ? { toolCalls } : {}),
            ...(message.stopReason === 'error' || message.stopReason === 'aborted'
                ? { isError: true }
                : {}),
        }
    }
    if (message.role === 'toolResult') {
        const details = isRecord(message.details) ? message.details : {}
        const block = readAssistantBlock(details.block)
        const permission = readPermissionNote(details.permission)
        const text =
            message.isError === true && typeof details.displayError === 'string'
                ? details.displayError
                : textOf(message.content)
        return {
            ...(block ? { block } : {}),
            ...(permission === null ? {} : { permission }),
            id: entry.id,
            role: 'tool',
            text: text.slice(0, 400),
            toolCallId: String(message.toolCallId),
            isError: message.isError === true,
        }
    }
    return null
}

// A provider may number its calls from zero again on each turn. The durable task
// identifies this approval across reconnects and distinguishes it from later ones.
export function approvalCallId(taskId: number, callId: string): string {
    return `${taskId}:${callId}`
}

/** Remembers what one stream already sent, so each frame is a difference. */
export class AssistantFrameTracker {
    private readonly sent = new Set<string>()
    private readonly calls = new Map<string, AssistantToolCallView>()
    private readonly toolResults = new Map<string, boolean>()
    // Undefined until the first frame, so a fresh stream always replaces what the client kept.
    private partial: string | undefined
    private reasoningPartial: string | undefined
    private running: boolean | undefined
    private activityKey = 'null'
    private lastTriggerTimestamp: number | undefined
    private fallbackRunStartedAt: number | undefined
    // The latest committed entry is a final answer, so a run still open is only settling.
    private answered = false
    private cutShort = false
    private approvals = ''
    private failure: string | null | undefined

    private contextTokens: number | null = null
    private compactedAt: number | null = null
    private usage = ''

    constructor(
        private readonly approvalTools: ReadonlySet<string>,
        private readonly contextWindow: number | null = null,
        private readonly contextModel?: { readonly provider: string; readonly id: string },
        private readonly now: () => number = Date.now
    ) {}

    observeUsageEntry(entry: { readonly kind: string; readonly model?: readonly unknown[] }) {
        const message = entry.model?.[0]
        if (!isRecord(message)) return
        if (
            (message.role === 'user' || message.role === 'toolResult') &&
            typeof message.timestamp === 'number' &&
            Number.isFinite(message.timestamp)
        ) {
            this.lastTriggerTimestamp = Math.max(this.lastTriggerTimestamp ?? 0, message.timestamp)
        }
        if (message.role === 'user' || message.role === 'toolResult') {
            this.answered = false
            this.cutShort = false
        } else if (message.role === 'assistant') {
            this.cutShort = message.stopReason === 'length'
            this.answered =
                (message.stopReason === 'stop' || message.stopReason === 'length') &&
                !(
                    Array.isArray(message.content) &&
                    message.content.some(part => isRecord(part) && part.type === 'toolCall')
                )
        }
        if (message.role === 'toolResult' && typeof message.toolCallId === 'string') {
            this.toolResults.set(message.toolCallId, message.isError === true)
        }
        if (entry.kind === 'pi.compaction') {
            if (typeof message.timestamp === 'number') this.compactedAt = message.timestamp
            this.contextTokens = null
        } else if (
            message.role === 'assistant' &&
            message.stopReason !== 'error' &&
            message.stopReason !== 'aborted' &&
            message.stopReason !== 'deferred' &&
            isRecord(message.usage)
        ) {
            const usage = message.usage
            const tokens =
                tokenCount(usage.totalTokens) ||
                tokenCount(usage.input) +
                    tokenCount(usage.output) +
                    tokenCount(usage.cacheRead) +
                    tokenCount(usage.cacheWrite)
            if (tokens > 0) {
                const matches =
                    this.contextModel === undefined ||
                    (message.model === this.contextModel.id &&
                        message.provider === this.contextModel.provider)
                this.contextTokens = matches ? tokens : null
            }
        }
    }

    next(
        view: {
            readonly entries: readonly unknown[]
            readonly docs: Json
        },
        snapshots?: ReadonlyMap<
            string,
            AssistantApprovalSnapshot | AssistantMemorySnapshot | ProjectGuidelineSnapshot
        >
    ): AssistantFrame | null {
        const frame: {
            entries?: AssistantEntryView[]
            partial?: { reset: boolean; append: string }
            reasoningPartial?: { reset: boolean; append: string }
            running?: boolean
            activity?: AssistantActivityView | null
            serverNow?: number
            approvals?: AssistantApprovalView[]
            failure?: string | null
            usage?: AssistantUsage
        } = {}

        const fresh: AssistantEntryView[] = []
        for (const entry of view.entries) {
            if (!isRecord(entry) || (typeof entry.id !== 'string' && typeof entry.id !== 'number'))
                continue
            const id = String(entry.id)
            if (this.sent.has(id)) continue
            this.sent.add(id)
            const source = {
                id,
                kind: String(entry.kind),
                ...(Array.isArray(entry.model) ? { model: entry.model as unknown[] } : {}),
            }
            this.observeUsageEntry(source)
            const rendered = renderEntry(source)
            if (rendered === null) continue
            for (const call of rendered.toolCalls ?? []) this.calls.set(call.id, call)
            fresh.push(rendered)
        }
        if (fresh.length > 0) frame.entries = fresh

        const usageDoc = view.docs['pi.usage']
        if (isRecord(usageDoc) && isRecord(usageDoc.models)) {
            let input = 0
            let output = 0
            let total = 0
            for (const usage of Object.values(usageDoc.models)) {
                if (!isRecord(usage)) continue
                const prompt =
                    tokenCount(usage.input) +
                    tokenCount(usage.cacheRead) +
                    tokenCount(usage.cacheWrite)
                const reply = tokenCount(usage.output)
                input += prompt
                output += reply
                total += tokenCount(usage.totalTokens) || prompt + reply
            }
            const usage = {
                input,
                output,
                total,
                contextTokens: this.contextTokens,
                contextWindow: this.contextWindow,
                compactedAt: this.compactedAt,
            }
            const key = JSON.stringify(usage)
            if (key !== this.usage) {
                this.usage = key
                frame.usage = usage
            }
        }

        const live = isRecord(view.docs['pi.live']) ? view.docs['pi.live'] : {}
        const generation = isRecord(live.generation) ? live.generation : {}
        const message = isRecord(generation.message) ? generation.message : {}
        const partial = textOf(message.content)
        if (partial !== this.partial) {
            frame.partial =
                this.partial !== undefined && partial.startsWith(this.partial)
                    ? { reset: false, append: partial.slice(this.partial.length) }
                    : { reset: true, append: partial }
            this.partial = partial
        }

        const thinking = thinkingOf(message.content)
        const reasoningPartial = thinking.text
        if (reasoningPartial !== this.reasoningPartial) {
            frame.reasoningPartial =
                this.reasoningPartial !== undefined &&
                reasoningPartial.startsWith(this.reasoningPartial)
                    ? { reset: false, append: reasoningPartial.slice(this.reasoningPartial.length) }
                    : { reset: true, append: reasoningPartial }
            this.reasoningPartial = reasoningPartial
        }

        const running = live.run !== undefined
        if (running !== this.running) frame.running = this.running = running
        if (!running) {
            this.fallbackRunStartedAt = undefined
        } else if (this.fallbackRunStartedAt === undefined) {
            this.fallbackRunStartedAt = this.now()
        }

        const tools = Array.isArray(live.tools) ? live.tools : []
        const slotTools: AssistantLiveToolView[] = tools
            .filter(
                (slot): slot is Json =>
                    isRecord(slot) &&
                    typeof slot.callId === 'string' &&
                    typeof slot.name === 'string' &&
                    isToolSlotStatus(slot.status)
            )
            .map(slot => {
                const id = String(slot.callId)
                const status = slot.status as AssistantLiveToolView['status']
                const isError = status === 'done' && this.toolResults.get(id) === true
                return {
                    id,
                    name: String(slot.name),
                    status,
                    ...(isError ? { isError: true } : {}),
                }
            })
        const streamedTools: AssistantLiveToolView[] =
            slotTools.length === 0 && Array.isArray(message.content)
                ? message.content
                      .filter(
                          (part): part is Json =>
                              isRecord(part) &&
                              part.type === 'toolCall' &&
                              typeof part.id === 'string' &&
                              part.id.length > 0 &&
                              typeof part.name === 'string' &&
                              part.name.length > 0
                      )
                      .map(part => ({
                          id: String(part.id),
                          name: String(part.name),
                          status: 'running' as const,
                      }))
                : []
        const liveTools = slotTools.length > 0 ? slotTools : streamedTools

        let activity: AssistantActivityView | null = null
        if (running) {
            const waitingForApproval =
                live.generation === undefined &&
                slotTools.length > 0 &&
                slotTools.every(
                    slot => slot.status === 'sleeping' && this.approvalTools.has(slot.name)
                )
            let lastBlockType: string | undefined
            if (Array.isArray(message.content)) {
                for (const part of message.content) {
                    if (isRecord(part) && typeof part.type === 'string') lastBlockType = part.type
                }
            }
            const phase: AssistantLivePhase = waitingForApproval
                ? 'approval'
                : liveTools.length > 0
                  ? 'tools'
                  : lastBlockType === 'thinking'
                    ? 'reasoning'
                    : partial.trim().length > 0
                      ? 'answering'
                      : thinking.present
                        ? 'reasoning'
                        : live.generation === undefined && this.answered
                          ? 'answering'
                          : 'thinking'
            const reasoningDurationMs = thinking.present ? reasoningDurationOf(message) : undefined
            const messageTimestamp =
                typeof message.timestamp === 'number' && Number.isFinite(message.timestamp)
                    ? message.timestamp
                    : undefined
            const startedAt =
                messageTimestamp ?? this.lastTriggerTimestamp ?? this.fallbackRunStartedAt!
            activity = {
                phase,
                startedAt,
                ...(thinking.present ? { hasReasoning: true } : {}),
                ...(reasoningDurationMs !== undefined ? { reasoningDurationMs } : {}),
                ...(liveTools.length > 0 ? { tools: liveTools } : {}),
            }
        }
        const activityKey = JSON.stringify(activity)
        if (activityKey !== this.activityKey) {
            frame.activity = activity
            if (activity !== null) frame.serverNow = this.now()
            this.activityKey = activityKey
        }

        const approvals = tools
            .filter(
                (slot): slot is Json & { taskId: number } =>
                    isRecord(slot) &&
                    typeof slot.taskId === 'number' &&
                    slot.status === 'sleeping' &&
                    this.approvalTools.has(String(slot.name)) &&
                    (slot.name !== 'propose_guideline' ||
                        isProjectGuidelineSnapshot(snapshots?.get(String(slot.callId))))
            )
            .map(slot => {
                const callId = String(slot.callId)
                const snapshot = snapshots?.get(callId)
                return {
                    callId: approvalCallId(slot.taskId, callId),
                    name: String(slot.name),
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
                ? this.cutShort && !running
                    ? 'model_length'
                    : null
                : [runFailure.reason, runFailure.detail]
                      .filter(part => typeof part === 'string' && part.length > 0)
                      .join(': ')
        if (failure !== this.failure) frame.failure = this.failure = failure

        return Object.keys(frame).length === 0 ? null : frame
    }
}
