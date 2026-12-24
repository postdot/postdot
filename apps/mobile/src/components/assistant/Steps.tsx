import {
    assistantLivePhase,
    type PanelState,
    type TranscriptRow,
} from '@postdot/core/assistant-conversation'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'

import { actionName, isReadAction } from '../../lib/assistant-actions'
import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'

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
}: {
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
                        borderRadius: RADIUS_SM,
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
export function ToolStep({ row }: { readonly row: ToolRow }) {
    const { say, theme, locale } = useApp()
    const { call, count, status } = row
    const action = actionName(call.name, say)
    const reads = isReadAction(call.name)
    const running = status === 'running'
    const text = running
        ? reads
            ? say('assistant_using', { action })
            : say('assistant_doing', { action })
        : reads
          ? say('assistant_used', { action })
          : say('assistant_did', { action })
    const color = status === 'failed' ? theme.danger : theme.muted
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {running ? (
                <ActivityIndicator size={14} color={theme.muted} />
            ) : (
                <SolarIcon
                    name={status === 'failed' ? 'alert' : status === 'waiting' ? 'clock' : 'check'}
                    color={color}
                    size={15}
                />
            )}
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
    const { say, theme, locale } = useApp()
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
                text={reasoningPartial}
                label={
                    timed
                        ? say('assistant_reasoning_elapsed', { duration: duration(elapsed) })
                        : say('assistant_reasoning_live')
                }
            />
        )
    return (
        <View
            accessibilityLiveRegion="polite"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size={14} color={theme.muted} />
            <Text style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 14 }}>
                {timed
                    ? say('assistant_thinking_elapsed', { duration: duration(elapsed) })
                    : say('assistant_thinking')}
            </Text>
        </View>
    )
}
