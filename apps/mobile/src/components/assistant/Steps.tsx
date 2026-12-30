import {
    assistantLivePhase,
    looksInSources,
    type PanelState,
    type TranscriptRow,
} from '@postdot/core/assistant-conversation'
import { gestureOfTool, isLookupTool } from '@postdot/core/assistant-gestures'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { actionName } from '../../lib/assistant-actions'
import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Gesture, GestureLine } from './Gesture'

type ToolRow = Extract<TranscriptRow, { call: unknown }>

function useDuration() {
    const { say, locale } = useApp()
    const count = (value: number) => formatLocaleNumber(locale, value)
    return (total: number) => {
        const minutes = Math.floor(total / 60)
        const seconds = total % 60
        if (minutes === 0) return say('assistant_duration_seconds', { seconds: count(seconds) })
        return seconds === 0
            ? say('assistant_duration_minutes', { minutes: count(minutes) })
            : say('assistant_duration_minutes_seconds', {
                  minutes: count(minutes),
                  seconds: count(seconds),
              })
    }
}

/** What the model thought before it answered: one quiet line that opens on its words. */
export function ReasoningStep({
    text = '',
    label,
    durationMs,
    truncated = false,
    live = false,
}: {
    /** The thoughts are still coming. */
    readonly live?: boolean
    readonly text?: string
    readonly label?: string
    readonly durationMs?: number
    readonly truncated?: boolean
}) {
    const { say, theme, locale, rtl } = useApp()
    const duration = useDuration()
    const [open, setOpen] = useState(false)
    const words = text.trim()
    const title =
        label ??
        (durationMs === undefined
            ? say('assistant_reasoning_summary')
            : say('assistant_thought_for', {
                  duration: duration(Math.max(1, Math.round(durationMs / 1000))),
              }))
    return (
        <View style={{ gap: 6 }}>
            <Pressable
                accessibilityRole={words === '' ? 'text' : 'button'}
                accessibilityState={words === '' ? {} : { expanded: open }}
                disabled={words === ''}
                hitSlop={8}
                onPress={() => setOpen(now => !now)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28 }}>
                {live ? (
                    <View style={{ marginEnd: 6 }}>
                        <Gesture gesture="thinking" />
                    </View>
                ) : null}
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 14 }}>
                    {title}
                </Text>
                {words === '' ? null : (
                    <SolarIcon
                        name={open ? 'chevronDown' : 'chevronRight'}
                        color={theme.muted}
                        size={14}
                        mirrored={rtl && !open}
                    />
                )}
            </Pressable>
            {open ? (
                <ScrollView
                    nestedScrollEnabled
                    style={{
                        maxHeight: 256,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                    }}
                    contentContainerStyle={{ padding: 12 }}>
                    <Text
                        selectable
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 20,
                            ...contentTextStyle(words),
                        }}>
                        {words}
                        {truncated ? `\n\n… ${say('assistant_reasoning_truncated')}` : ''}
                    </Text>
                </ScrollView>
            ) : null}
        </View>
    )
}

/** One thing the assistant did, or is doing. */
export function ToolStep({
    row,
    project,
}: {
    readonly row: ToolRow
    /** The project it works in, when there is one. */
    readonly project?: string | undefined
}) {
    const { say, theme, locale } = useApp()
    const { call, count, status } = row
    const action = actionName(call.name, say)
    const reads = isLookupTool(call.name)
    const running = status === 'running'
    const text = running
        ? looksInSources(call.name) && project !== undefined
            ? say('source_searching_label', { project })
            : reads
              ? say('assistant_using', { action })
              : say('assistant_doing', { action })
        : reads
          ? say('assistant_used', { action })
          : say('assistant_did', { action })
    const color = status === 'failed' ? theme.danger : theme.muted
    if (running)
        return (
            <GestureLine
                gesture={gestureOfTool(call.name, reads)}
                label={count > 1 ? `${text} (${formatLocaleNumber(locale, count)}×)` : text}
            />
        )
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <SolarIcon
                name={status === 'failed' ? 'alert' : status === 'waiting' ? 'clock' : 'check'}
                color={color}
                size={15}
            />
            <Text style={{ flex: 1, color, fontFamily: fontFor(400, locale), fontSize: 14 }}>
                {text}
                {count > 1 ? ` (${formatLocaleNumber(locale, count)}×)` : ''}
            </Text>
        </View>
    )
}

/** The line that says an answer is on its way, and for how long, with the thoughts as they come. */
export function LiveStep({
    state,
    sentAt,
}: {
    readonly state: PanelState
    /** When a message left that the server has not answered yet, on this phone's clock. */
    readonly sentAt: number | null
}) {
    const { say } = useApp()
    const duration = useDuration()
    const phase = assistantLivePhase(state, sentAt !== null)
    const since =
        phase !== 'thinking' && phase !== 'reasoning'
            ? null
            : state.activity === null
              ? sentAt
              : state.activity.startedAt - state.clockOffsetMs
    const [now, setNow] = useState(Date.now)
    useEffect(() => {
        if (since === null) return
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
    }, [since])

    const { reasoningPartial, activity } = state
    if (
        phase === 'answering' &&
        (reasoningPartial.trim() !== '' || activity?.hasReasoning === true)
    )
        return <ReasoningStep text={reasoningPartial} durationMs={activity?.reasoningDurationMs} />
    if (phase !== 'thinking' && phase !== 'reasoning') return null
    const elapsed = since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000))
    const timed = elapsed >= 3
    if (phase === 'reasoning')
        return (
            <ReasoningStep
                live
                text={reasoningPartial}
                label={
                    timed
                        ? say('assistant_reasoning_elapsed', { duration: duration(elapsed) })
                        : say('assistant_reasoning_live')
                }
            />
        )
    return (
        <GestureLine
            gesture="thinking"
            label={
                timed
                    ? say('assistant_thinking_elapsed', { duration: duration(elapsed) })
                    : say('assistant_thinking')
            }
        />
    )
}

/** One turn of the smile, as long as its gesture. */
const DONE_MS = 3_400

/**
 * Under the answer: the logo writes while the words arrive, then says that it is done and leaves.
 * An answer that was stopped, failed or waits for a decision is not done.
 */
export function AnswerStep({
    conversationId,
    running,
    answering,
    completed,
}: {
    readonly conversationId: string | null
    readonly running: boolean
    readonly answering: boolean
    /** Whether a run that is over went to its end. */
    readonly completed: boolean
}) {
    const { say } = useApp()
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
    if (done) return <GestureLine gesture="done" label={say('common_done')} />
    if (running && answering)
        return <GestureLine gesture="writing" label={say('assistant_writing_label')} />
    return null
}
