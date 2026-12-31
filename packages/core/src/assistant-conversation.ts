import type { AssistantApprovalSnapshot } from './assistant-approval'
import { assistantDisplayToolNames, type AssistantBlock } from './assistant-block'
import type { AssistantMemorySnapshot } from './assistant-memory'
import type { PermissionNote } from './assistant-permissions'
import type { ProjectGuidelineSnapshot } from './project-guidelines'
import { pagesOfAnswer, type SourcePage } from './source-pages'

/**
 * A private conversation as a client follows it: the frames of its stream, applied one after the
 * other. Studio and the phone app both read it through this file.
 */

export interface ToolCallView {
    readonly id: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
}

export type AssistantLivePhase = 'thinking' | 'reasoning' | 'tools' | 'answering' | 'approval'

export interface LiveToolView {
    readonly id: string
    readonly name: string
    readonly status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done'
    readonly isError?: boolean
}

export interface ActivityView {
    readonly phase: AssistantLivePhase
    /** Server clock; compare with `PanelState.clockOffsetMs` applied. */
    readonly startedAt: number
    readonly hasReasoning?: boolean
    /** Measured on the server from thinking start to thinking end, as on the committed entry. */
    readonly reasoningDurationMs?: number
    readonly tools?: readonly LiveToolView[]
}

export interface EntryView {
    readonly id: string
    readonly role: 'user' | 'assistant' | 'tool'
    readonly text: string
    readonly reasoning?: string
    readonly reasoningRedacted?: boolean
    readonly reasoningTruncated?: boolean
    readonly reasoningDurationMs?: number
    readonly toolCalls?: readonly ToolCallView[]
    readonly toolCallId?: string
    readonly isError?: boolean
    readonly block?: AssistantBlock
    readonly permission?: PermissionNote
    /** Pages of project sources a tool showed. */
    readonly pages?: readonly SourcePage[]
    readonly choiceEntryId?: string
    readonly projectId?: string
}

export type ToolRowStatus = 'running' | 'done' | 'failed' | 'waiting'

export interface ReasoningRow {
    readonly kind: 'reasoning'
    readonly id: string
    readonly reasoning?: string
    readonly reasoningRedacted?: boolean
    readonly reasoningTruncated?: boolean
    readonly reasoningDurationMs?: number
}

/** Two thoughts in a row read as one. */
function joinReasoning(first: ReasoningRow, second: ReasoningRow): ReasoningRow {
    const text = [first.reasoning, second.reasoning].filter(Boolean).join('\n\n')
    const took = [first, second].flatMap(row => row.reasoningDurationMs ?? [])
    return {
        kind: 'reasoning',
        id: first.id,
        ...(text === '' ? { reasoningRedacted: true } : { reasoning: text }),
        ...(first.reasoningTruncated || second.reasoningTruncated
            ? { reasoningTruncated: true }
            : {}),
        ...(took.length === 0 ? {} : { reasoningDurationMs: took.reduce((a, b) => a + b) }),
    }
}

export type TranscriptRow =
    | {
          readonly entry: EntryView
          /** The pages this answer stands on. */
          readonly pages?: readonly SourcePage[]
      }
    | ReasoningRow
    | { readonly call: ToolCallView; count: number; status: ToolRowStatus }
    | { readonly kind: 'permission'; readonly id: string; readonly note: PermissionNote }

function mergeToolStatus(current: ToolRowStatus, next: ToolRowStatus): ToolRowStatus {
    if (current === 'running' || next === 'running') return 'running'
    if (current === 'waiting' || next === 'waiting') return 'waiting'
    if (current === 'failed' || next === 'failed') return 'failed'
    return 'done'
}

function statusOfLiveTool(slot: LiveToolView, resultIsError?: boolean): ToolRowStatus {
    if (slot.status === 'pending' || slot.status === 'running' || slot.status === 'waiting')
        return 'running'
    if (slot.status === 'sleeping') return 'waiting'
    return slot.isError === true || resultIsError === true ? 'failed' : 'done'
}

export function isDisplayToolName(name: string): boolean {
    return assistantDisplayToolNames.some(candidate => candidate === name)
}

/** Tools that look in the sources of a project. Once done, the pages under the answer say it. */
export const looksInSources = (name: string): boolean =>
    name === 'search_sources' || name === 'read_source'

export interface LiveReasoningRow {
    readonly text: string
    readonly hasReasoning: boolean
    readonly reasoningDurationMs?: number
}

/** Written for the model, by what checks its calls: nothing was attempted yet. */
const isForModel = (text: string) => text.startsWith('<harness>')

/** Calls written wrong, then right, in the same answer: a step, not an outcome. */
function recoveredCalls(
    entries: readonly EntryView[],
    results: ReadonlyMap<ToolCallView, EntryView>
): ReadonlySet<ToolCallView> {
    const recovered = new Set<ToolCallView>()
    const succeeded = new Set<string>()
    for (const entry of [...entries].reverse()) {
        if (entry.role === 'user') succeeded.clear()
        for (const call of [...(entry.toolCalls ?? [])].reverse()) {
            const result = results.get(call)
            if (result === undefined) continue
            if (result.isError !== true) succeeded.add(call.name)
            else if (
                (isForModel(result.text) || call.name === 'propose_versions') &&
                succeeded.has(call.name)
            )
                recovered.add(call)
        }
    }
    return recovered
}

export function assistantTranscriptRows(
    entries: readonly EntryView[],
    liveTools: readonly LiveToolView[] = [],
    liveReasoning?: LiveReasoningRow
): TranscriptRow[] {
    const rows: TranscriptRow[] = []
    const liveById = new Map(liveTools.map(tool => [tool.id, tool]))
    // Provider call IDs can start over in each answer. Match results to calls from
    // the preceding assistant message and reserve live updates for the current batch.
    const batch = new Map<string, ToolCallView>()
    const results = new Map<ToolCallView, EntryView>()
    for (const entry of entries) {
        if (entry.role !== 'tool') {
            batch.clear()
            for (const call of entry.toolCalls ?? []) batch.set(call.id, call)
        } else if (entry.toolCallId) {
            const call = batch.get(entry.toolCallId)
            if (call) results.set(call, entry)
        }
    }
    const recovered = recoveredCalls(entries, results)
    const corrected = new Set([...recovered].map(call => results.get(call)))
    const seenCallIds = new Set<string>()
    const said = new Set<string>()
    let read: readonly SourcePage[] = []
    const pushTool = (call: ToolCallView, status: ToolRowStatus) => {
        if (isDisplayToolName(call.name)) return
        if (status === 'done' && looksInSources(call.name)) return
        const last = rows.at(-1)
        if (last && 'call' in last && last.call.name === call.name) {
            last.count++
            last.status = mergeToolStatus(last.status, status)
        } else {
            rows.push({ call, count: 1, status })
        }
    }

    for (const entry of entries) {
        if (entry.role === 'user') read = []
        if (entry.pages !== undefined) read = [...read, ...entry.pages]
        if (entry.role === 'assistant' && !entry.block) {
            if (entry.reasoning || entry.reasoningRedacted) {
                const row: ReasoningRow = {
                    kind: 'reasoning',
                    id: `${entry.id}:reasoning`,
                    ...(entry.reasoning ? { reasoning: entry.reasoning } : {}),
                    ...(entry.reasoningRedacted ? { reasoningRedacted: true } : {}),
                    ...(entry.reasoningTruncated ? { reasoningTruncated: true } : {}),
                    ...(entry.reasoningDurationMs !== undefined
                        ? { reasoningDurationMs: entry.reasoningDurationMs }
                        : {}),
                }
                const last = rows.at(-1)
                // Nothing is shown between two thoughts when it only looked in the sources.
                if (last && 'kind' in last && last.kind === 'reasoning')
                    rows[rows.length - 1] = joinReasoning(last, row)
                else rows.push(row)
            }
            for (const call of entry.toolCalls ?? []) {
                const result = results.get(call)
                const slot = batch.get(call.id) === call ? liveById.get(call.id) : undefined
                const liveSlot = result === undefined || slot?.status === 'done' ? slot : undefined
                if (liveSlot) seenCallIds.add(call.id)
                const status: ToolRowStatus = recovered.has(call)
                    ? 'done'
                    : liveSlot
                      ? statusOfLiveTool(liveSlot, result?.isError)
                      : result?.isError === true
                        ? 'failed'
                        : 'done'
                pushTool(call, status)
            }
            if (entry.text === '') continue
        }
        if (entry.role === 'user') said.clear()
        const note = entry.permission
        const about = note && `${note.kind}:${note.family}:${note.project.id}`
        // Said once for the request, however many times the action ran.
        if (note !== undefined && about !== undefined && !said.has(about)) {
            said.add(about)
            if (entry.block) rows.push({ entry })
            rows.push({ kind: 'permission', id: `${entry.id}:permission`, note })
            continue
        }
        // The step shows as failed already.
        if (
            entry.role === 'tool' &&
            !entry.block &&
            (!entry.isError || isForModel(entry.text) || corrected.has(entry))
        )
            continue
        // What was read counts for the answer, not for the words on the way to it.
        const pages =
            entry.role === 'assistant' && (entry.toolCalls ?? []).length === 0
                ? pagesOfAnswer(entry.text, read)
                : []
        if (pages.length > 0) read = []
        rows.push(pages.length === 0 ? { entry } : { entry, pages })
    }

    const uncommittedTools = liveTools.filter(
        tool => !seenCallIds.has(tool.id) && !isDisplayToolName(tool.name)
    )
    if (
        uncommittedTools.length > 0 &&
        liveReasoning &&
        (liveReasoning.hasReasoning || liveReasoning.text.trim().length > 0)
    ) {
        const trimmed = liveReasoning.text.trim()
        rows.push({
            kind: 'reasoning',
            id: 'live:reasoning',
            ...(trimmed.length > 0 ? { reasoning: trimmed } : { reasoningRedacted: true }),
            ...(liveReasoning.reasoningDurationMs !== undefined
                ? { reasoningDurationMs: liveReasoning.reasoningDurationMs }
                : {}),
        })
    }

    for (const tool of uncommittedTools) {
        pushTool({ id: tool.id, name: tool.name, arguments: {} }, statusOfLiveTool(tool))
    }

    return rows
}

interface ApprovalView {
    readonly callId: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
    /** Server-captured details the card renders and execution re-verifies (ADR-105, ADR-106). */
    readonly snapshot?:
        | AssistantApprovalSnapshot
        | AssistantMemorySnapshot
        | ProjectGuidelineSnapshot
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
    readonly reasoningPartial?: { readonly reset: boolean; readonly append: string }
    readonly running?: boolean
    readonly activity?: ActivityView | null
    readonly serverNow?: number
    readonly approvals?: readonly ApprovalView[]
    readonly failure?: string | null
}

export interface PanelState {
    readonly usage?: AssistantUsage
    readonly entries: readonly EntryView[]
    readonly partial: string
    readonly reasoningPartial: string
    readonly running: boolean
    readonly activity: ActivityView | null
    /** Server clock minus this browser's clock, from the latest activity frame. */
    readonly clockOffsetMs: number
    readonly approvals: readonly ApprovalView[]
    readonly failure: string | null
}

export const emptyState: PanelState = {
    entries: [],
    partial: '',
    reasoningPartial: '',
    running: false,
    activity: null,
    clockOffsetMs: 0,
    approvals: [],
    failure: null,
}

/** Shared working status so the floating launcher and conversation transcript stay in sync. */
export function isAssistantWorking(state: PanelState, pendingSend = false): boolean {
    if (pendingSend) return true
    if (!state.running) return false
    if (state.activity?.phase === 'approval') return false
    if (state.activity === null && state.approvals.length > 0 && state.partial === '') return false
    return true
}

export function applyFrame(
    state: PanelState,
    frame: Frame,
    receivedAt: number = Date.now()
): PanelState {
    const usage = frame.usage ?? state.usage
    const running = frame.running ?? state.running
    return {
        ...(usage ? { usage } : {}),
        entries:
            frame.entries === undefined
                ? state.entries
                : [
                      ...new Map(
                          [...state.entries, ...frame.entries].map(entry => [entry.id, entry])
                      ).values(),
                  ].sort((left, right) => Number(left.id) - Number(right.id)),
        partial:
            frame.partial === undefined
                ? state.partial
                : frame.partial.reset
                  ? frame.partial.append
                  : state.partial + frame.partial.append,
        reasoningPartial:
            frame.reasoningPartial === undefined
                ? state.reasoningPartial
                : frame.reasoningPartial.reset
                  ? frame.reasoningPartial.append
                  : state.reasoningPartial + frame.reasoningPartial.append,
        running,
        activity:
            frame.activity === undefined
                ? frame.running === false
                    ? null
                    : state.activity
                : frame.activity,
        clockOffsetMs:
            frame.serverNow === undefined ? state.clockOffsetMs : frame.serverNow - receivedAt,
        approvals: frame.approvals ?? state.approvals,
        failure: frame.failure === undefined ? state.failure : frame.failure,
    }
}

/**
 * One stream frame applied to the kept state. The first frame after a (re)connect replays the
 * conversation from its start, so it replaces the kept entries; when it carries only history,
 * the live fields stay until the live frame that follows, so the transcript does not blink.
 */
export function applyStreamFrame(
    current: { readonly id: string | undefined; readonly state: PanelState },
    conversationId: string | undefined,
    frame: Frame,
    replacing: boolean,
    receivedAt: number = Date.now()
): { readonly id: string | undefined; readonly state: PanelState } {
    const same = current.id === conversationId
    const base = replacing
        ? same && frame.running === undefined
            ? { ...current.state, entries: [] }
            : emptyState
        : same
          ? current.state
          : emptyState
    return { id: conversationId, state: applyFrame(base, frame, receivedAt) }
}

/**
 * Where a conversation moves to another project: before which of the person's messages, and
 * whether the next message would leave in another project than the last one.
 */
export function assistantProjectChanges(
    entries: readonly EntryView[],
    openProjectId: string | null
): { readonly before: ReadonlyMap<string, string>; readonly next?: string } {
    const before = new Map<string, string>()
    let last: string | undefined
    for (const entry of entries) {
        if (entry.projectId === undefined) continue
        if (last !== undefined && last !== entry.projectId) before.set(entry.id, entry.projectId)
        last = entry.projectId
    }
    return last === undefined || openProjectId === null || last === openProjectId
        ? { before }
        : { before, next: openProjectId }
}

/**
 * What the live line says while an answer is on its way, or null when it says nothing. A message
 * just sent counts before the server has seen it, and steps that show themselves count as thinking.
 */
export function assistantLivePhase(
    { activity, running, partial }: Pick<PanelState, 'activity' | 'running' | 'partial'>,
    pendingSend: boolean
): AssistantLivePhase | null {
    if (activity !== null)
        return activity.phase === 'tools' &&
            (activity.tools ?? []).every(tool => isDisplayToolName(tool.name))
            ? 'thinking'
            : activity.phase
    return pendingSend || (running && partial === '') ? 'thinking' : null
}

export interface ContextUsageMetrics {
    readonly ratio: number | null
    readonly percent: number | null
    readonly tone: 'normal' | 'attention' | 'critical'
}

/** How full the memory of the model is with this conversation. */
export function computeContextUsageMetrics(usage: AssistantUsage): ContextUsageMetrics {
    const { contextTokens, contextWindow } = usage
    if (contextWindow === null || contextWindow <= 0 || contextTokens === null) {
        return { ratio: null, percent: null, tone: 'normal' }
    }
    const clamped = Math.max(0, Math.min(1, contextTokens / contextWindow))
    const percent = Math.round(clamped * 100)
    const tone = percent >= 90 ? 'critical' : percent >= 75 ? 'attention' : 'normal'
    return { ratio: clamped, percent, tone }
}

/** An empty account, as each service words it, some under 429 or 403. */
const BALANCE =
    /balance is (?:empty|insufficient)|insufficient[_ ](?:credits?|balance|funds)|insufficient_quota|exceeded_current_quota|exceeded your current quota|have any credits|余额不足/i

/** Different model protocols put the HTTP status first or after the provider name. */
export function assistantFailureKind(failure: string) {
    if (failure === 'model_length') return 'length'
    if (!failure.startsWith('model_error: ')) return 'unknown'
    const detail = failure.slice('model_error: '.length)
    const status = /^(?:[\w-]+ API error \()?(\d{3})\b/i.exec(detail)?.[1]
    if (/FreeUsageLimitError|Free models work in OpenCode/i.test(detail)) return 'free'
    if (BALANCE.test(detail)) return 'balance'
    if (status === '401' || /(?:incorrect|invalid) api key/i.test(detail)) return 'key'
    if (status === '402') return 'billing'
    if (status === '403') return 'access'
    if (status === '404' || /model_not_found|unknown model\b/i.test(detail)) return 'missing'
    if (status === '408' || /timed out|timeout/i.test(detail)) return 'timeout'
    if (
        (status === '429' && /per[-_ ]day|daily|\bTPD\b/i.test(detail)) ||
        (status === undefined &&
            /\bdaily (?:rate )?(?:limit|quota) (?:exceeded|reached)\b/i.test(detail))
    )
        return 'daily'
    if (status === '429' || status?.startsWith('5')) return 'temporary'
    if (/^Connection error|ECONNREFUSED|ENOTFOUND|Unable to connect/i.test(detail))
        return 'unreachable'
    return 'unknown'
}

/** The account has no requests left today, whichever of the provider's models is asked. */
export const assistantDailyLimit = (failure: string) => assistantFailureKind(failure) === 'daily'

/** Whether changing providers could get the person an answer. */
export const assistantModelUnavailable = (failure: string) => {
    const kind = assistantFailureKind(failure)
    return kind !== 'unknown' && kind !== 'length'
}
