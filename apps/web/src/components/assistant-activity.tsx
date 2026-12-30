import {
    assistantLivePhase,
    type ActivityView,
    type ToolRowStatus,
} from '@postdot/core/assistant-conversation'
import { gestureOfTool } from '@postdot/core/assistant-gestures'
import { m as motion } from '@postdot/ui/motion'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { useEffect, useId, useRef, useState } from 'react'

import { AssistantGesture } from '@/components/assistant-gesture'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

const ELAPSED_THRESHOLD_SECONDS = 3

export function formatActivityDuration(totalSeconds: number): string {
    const seconds = Math.max(0, Math.floor(totalSeconds))
    if (seconds < 60) return m.assistant_duration_seconds({ seconds: formatMessageNumber(seconds) })
    const minutes = Math.floor(seconds / 60)
    const remainder = seconds % 60
    if (remainder === 0)
        return m.assistant_duration_minutes({ minutes: formatMessageNumber(minutes) })
    return m.assistant_duration_minutes_seconds({
        minutes: formatMessageNumber(minutes),
        seconds: formatMessageNumber(remainder),
    })
}

function elapsedSecondsSince(startedAt: number): number {
    return Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
}

/** Seconds since `startedAt`, a time on this browser's clock. */
function useElapsedSeconds(startedAt: number | null): number {
    const [, setTick] = useState(0)
    useEffect(() => {
        if (startedAt === null) return
        const interval = setInterval(() => setTick(count => count + 1), 1_000)
        return () => clearInterval(interval)
    }, [startedAt])
    return startedAt === null ? 0 : elapsedSecondsSince(startedAt)
}

/** Its rows take `layout="position"`: the list stretches as it grows, the logo must not. */
const GESTURE_LINE = 'flex min-h-9 min-w-0 items-center gap-2.5 text-sm text-muted-foreground'

/** The expanded reasoning text; committed reasoning may arrive shortened by the server. */
export function AssistantReasoningContent({
    id,
    text,
    truncated = false,
}: {
    readonly id: string
    readonly text: string
    readonly truncated?: boolean
}) {
    return (
        <div
            id={id}
            data-assistant-reasoning-content="true"
            className="mt-1.5 max-h-64 overflow-y-auto rounded-[3px] bg-muted/50 px-3 py-2 text-xs leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
            {text}
            {truncated ? (
                <span
                    data-assistant-reasoning-truncated="true"
                    className="mt-2 block text-muted-foreground">
                    {`… ${m.assistant_reasoning_truncated()}`}
                </span>
            ) : null}
        </div>
    )
}

export function AssistantReasoningBlock({
    reasoning,
    reasoningTruncated,
    reasoningDurationMs,
}: {
    readonly reasoning?: string
    readonly reasoningTruncated?: boolean
    readonly reasoningDurationMs?: number
}) {
    const [expanded, setExpanded] = useState(false)
    const panelId = useId()
    const trimmed = reasoning?.trim() ?? ''
    const label =
        reasoningDurationMs !== undefined
            ? m.assistant_thought_for({
                  duration: formatActivityDuration(
                      Math.max(1, Math.round(reasoningDurationMs / 1000))
                  ),
              })
            : m.assistant_reasoning_summary()

    if (trimmed.length === 0) {
        return (
            <p data-assistant-reasoning="true" className="text-xs text-muted-foreground">
                {label}
            </p>
        )
    }

    return (
        <div data-assistant-reasoning="true" className="min-w-0">
            <button
                type="button"
                aria-expanded={expanded}
                aria-controls={panelId}
                onClick={() => setExpanded(open => !open)}
                className="group inline-flex max-w-full cursor-pointer items-center gap-1 rounded-[3px] py-0.5 text-start text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="truncate">{label}</span>
                <AltArrowRightIcon
                    aria-hidden="true"
                    className={
                        'size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150 motion-reduce:transition-none ' +
                        (expanded ? 'rotate-90' : '')
                    }
                />
            </button>
            {expanded ? (
                <AssistantReasoningContent
                    id={panelId}
                    text={trimmed}
                    truncated={reasoningTruncated === true}
                />
            ) : null}
        </div>
    )
}

export function AssistantToolRow({
    name,
    label,
    isReadTool,
    count,
    formattedCount,
    status,
    sentence,
}: {
    readonly name: string
    readonly label: string
    /** Says what it does now, instead of the name of the step. */
    readonly sentence?: string | undefined
    readonly isReadTool: boolean
    readonly count: number
    readonly formattedCount: string
    readonly status: ToolRowStatus
}) {
    const suffix =
        count > 1 ? (
            <span className="text-muted-foreground tabular-nums">{` (${formattedCount}×)`}</span>
        ) : null

    if (status === 'running') {
        const text =
            sentence ??
            (isReadTool
                ? m.assistant_using({ action: label })
                : m.assistant_doing({ action: label }))
        return (
            <motion.li layout data-assistant-tool-status="running" className={GESTURE_LINE}>
                <AssistantGesture gesture={gestureOfTool(name, isReadTool)} />
                <span className="min-w-0 break-words">
                    {text}
                    {suffix}
                </span>
            </motion.li>
        )
    }

    const text = isReadTool
        ? m.assistant_used({ action: label })
        : m.assistant_did({ action: label })

    if (status === 'failed') {
        return (
            <motion.li
                layout
                data-assistant-tool-status="failed"
                className="flex min-w-0 items-center gap-1.5 text-xs text-destructive-foreground">
                <DangerTriangleIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="min-w-0 break-words">
                    {text}
                    {count > 1 ? ` (${formattedCount}×)` : null}
                </span>
            </motion.li>
        )
    }

    return (
        <motion.li
            layout
            data-assistant-tool-status={status}
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {status === 'waiting' ? (
                <ClockCircleIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground/70"
                />
            ) : (
                <CheckIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground/70"
                />
            )}
            <span className="min-w-0 break-words">
                {text}
                {count > 1 ? <span className="tabular-nums">{` (${formattedCount}×)`}</span> : null}
            </span>
        </motion.li>
    )
}

export function AssistantLiveActivity({
    running,
    pendingSendStartedAt,
    activity,
    clockOffsetMs,
    reasoningPartial,
    partial,
}: {
    readonly running: boolean
    readonly pendingSendStartedAt: number | null
    readonly activity: ActivityView | null
    /** Server clock minus this browser's clock; `activity.startedAt` is a server time. */
    readonly clockOffsetMs: number
    readonly reasoningPartial: string
    readonly partial: string
}) {
    const [expanded, setExpanded] = useState(false)
    const panelId = useId()

    const phase = assistantLivePhase({ activity, running, partial }, pendingSendStartedAt !== null)

    const startedAt =
        phase === 'thinking' || phase === 'reasoning'
            ? activity !== null
                ? activity.startedAt - clockOffsetMs
                : pendingSendStartedAt
            : null
    const elapsed = useElapsedSeconds(startedAt)

    const hasReasoning = reasoningPartial.trim().length > 0 || activity?.hasReasoning === true
    useEffect(() => {
        if (phase === null) setExpanded(false)
    }, [phase])

    if (phase === null || phase === 'approval' || phase === 'tools') return null

    if (phase === 'answering') {
        if (!hasReasoning) return null
        return (
            <motion.li layout={false}>
                <AssistantReasoningBlock
                    reasoning={reasoningPartial}
                    reasoningDurationMs={activity?.reasoningDurationMs}
                />
            </motion.li>
        )
    }

    const showTimer = elapsed >= ELAPSED_THRESHOLD_SECONDS
    const duration = showTimer ? formatActivityDuration(elapsed) : ''

    if (phase === 'reasoning') {
        const text = showTimer
            ? m.assistant_reasoning_elapsed({ duration })
            : m.assistant_reasoning_live()
        const trimmed = reasoningPartial.trim()
        return (
            <motion.li layout="position" data-assistant-activity="reasoning" className="min-w-0">
                {trimmed.length > 0 ? (
                    <>
                        <div className={GESTURE_LINE}>
                            <AssistantGesture gesture="thinking" />
                            <button
                                type="button"
                                aria-expanded={expanded}
                                aria-controls={panelId}
                                onClick={() => setExpanded(open => !open)}
                                className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-[3px] py-0.5 text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                                <span className="tabular-nums">{text}</span>
                                <AltArrowRightIcon
                                    aria-hidden="true"
                                    className={
                                        'size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150 motion-reduce:transition-none ' +
                                        (expanded ? 'rotate-90' : '')
                                    }
                                />
                            </button>
                        </div>
                        {expanded ? (
                            <AssistantReasoningContent id={panelId} text={trimmed} />
                        ) : null}
                    </>
                ) : (
                    <span className={GESTURE_LINE}>
                        <AssistantGesture gesture="thinking" />
                        <span className="tabular-nums">{text}</span>
                    </span>
                )}
            </motion.li>
        )
    }

    const text = showTimer ? m.assistant_thinking_elapsed({ duration }) : m.assistant_thinking()
    return (
        <motion.li layout="position" data-assistant-activity="thinking" className={GESTURE_LINE}>
            <AssistantGesture gesture="thinking" />
            <span className="tabular-nums">{text}</span>
        </motion.li>
    )
}

/** One turn of the smile, as long as its gesture. */
const DONE_MS = 3_400

/**
 * Under the answer: the logo writes while the words arrive, then says that it is done and leaves.
 * An answer that was stopped, failed or waits for a decision is not done.
 */
export function AssistantAnswerActivity({
    conversationId,
    running,
    answering,
    completed,
}: {
    readonly conversationId: string | undefined
    readonly running: boolean
    readonly answering: boolean
    /** Whether a run that is over went to its end. */
    readonly completed: boolean
}) {
    const [done, setDone] = useState(false)
    const last = useRef({ conversationId, running })
    useEffect(() => {
        const before = last.current
        last.current = { conversationId, running }
        const finished =
            before.running && !running && before.conversationId === conversationId && completed
        setDone(finished)
        if (!finished) return
        const timer = setTimeout(() => setDone(false), DONE_MS)
        return () => clearTimeout(timer)
        // `completed` is read when the run ends; a later change says nothing of that run.
    }, [conversationId, running])
    if (!done && !(running && answering)) return null
    return (
        <motion.li
            layout="position"
            data-assistant-activity={done ? 'done' : 'writing'}
            className={GESTURE_LINE}>
            <AssistantGesture gesture={done ? 'done' : 'writing'} />
            <span>{done ? m.common_done() : m.assistant_writing_label()}</span>
        </motion.li>
    )
}
