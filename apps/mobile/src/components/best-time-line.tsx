import { useCallback, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { getChannelBestTime } from '../lib/api'
import type { BestTimeResponse } from '../lib/api'
import { bestTimeSlotInstants, fillBestTimeNote } from '../lib/best-time'
import { formatTimeOnly, localeTag, weekdayLabels } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

function useBestTime(channelId: string) {
    const { client, projectId } = useApp()
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null || projectId === null
                ? null
                : getChannelBestTime(client, projectId, channelId, signal),
        [client, projectId, channelId]
    )
    return useCachedQuery(
        projectId === null ? null : queryKeys.bestTime(projectId, channelId),
        load
    )
}

/**
 * The best-time hint under the schedule picker, mirroring Studio: one
 * channel selected names its usual best times as tappable slots (or says
 * there is not enough data yet); several selected with any hint asks for one
 * channel; no hint anywhere stays silent. A hint is advisory only.
 */
export function BestTimeLine({
    channelIds,
    onPick,
    disabled = false,
}: {
    readonly channelIds: readonly string[]
    readonly onPick: (instant: number) => void
    readonly disabled?: boolean
}) {
    if (channelIds.length === 1) {
        return <SingleBestTime channelId={channelIds[0]!} onPick={onPick} disabled={disabled} />
    }
    if (channelIds.length > 1) return <MultiBestTimeHints channelIds={channelIds} />
    return null
}

function SingleBestTime({
    channelId,
    onPick,
    disabled,
}: {
    readonly channelId: string
    readonly onPick: (instant: number) => void
    readonly disabled: boolean
}) {
    const { t, theme, locale } = useApp()
    const query = useBestTime(channelId)
    const data = query.data ?? null
    if (data === null) return null
    if (data.status === 'insufficient') {
        return (
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                }}>
                {t('composer_best_time_empty')}
            </Text>
        )
    }
    const slots = bestTimeSlotInstants(data, Date.now())
    if (slots.length === 0) return null
    const labels = slots.map(slot => {
        // weekdayLabels is Monday-first; the slots count Sunday as 0.
        const weekday = weekdayLabels(locale, data.timeZone)[(slot.weekday + 6) % 7] ?? ''
        return `${weekday} ${formatTimeOnly(locale, slot.instant, data.timeZone)}`
    })
    const parts = new Intl.ListFormat(localeTag(locale), { type: 'conjunction' }).formatToParts(
        labels
    )
    let slotIndex = 0
    return (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 19,
            }}>
            {`${t('composer_best_time_label')} `}
            {parts.map((part, index) => {
                if (part.type === 'literal') return <Text key={index}>{part.value}</Text>
                const slot = slots[slotIndex]
                const label = labels[slotIndex]
                slotIndex += 1
                if (slot === undefined || label === undefined) return null
                return (
                    <Pressable
                        key={index}
                        accessibilityRole="button"
                        accessibilityLabel={t('composer_best_time_set_label').replace(
                            '{time}',
                            label
                        )}
                        disabled={disabled}
                        onPress={() => onPick(slot.instant)}
                        hitSlop={4}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                textDecorationLine: 'underline',
                            }}>
                            {label}
                        </Text>
                    </Pressable>
                )
            })}
            {` (${fillBestTimeNote(t('composer_best_time_note'), data.sampleSize)})`}
        </Text>
    )
}

function MultiBestTimeHints({ channelIds }: { readonly channelIds: readonly string[] }) {
    const { t, theme, locale } = useApp()
    const [anyOk, setAnyOk] = useState(false)
    if (!anyOk) {
        return (
            <View>
                {channelIds.map(channelId => (
                    <ChannelHintProbe key={channelId} channelId={channelId} onResult={setAnyOk} />
                ))}
            </View>
        )
    }
    return (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
            }}>
            {t('composer_best_time_pick_hint')}
        </Text>
    )
}

function ChannelHintProbe({
    channelId,
    onResult,
}: {
    readonly channelId: string
    readonly onResult: (hasHint: boolean) => void
}) {
    const query = useBestTime(channelId)
    const data: BestTimeResponse | null = query.data ?? null
    useEffect(() => {
        if (data?.status === 'ok') onResult(true)
    }, [data, onResult])
    return null
}
