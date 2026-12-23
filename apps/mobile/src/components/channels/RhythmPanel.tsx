import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, Text, TextInput, View } from 'react-native'

import { isAuthenticationError, isTimeoutError } from '../../lib/api'
import { getRhythm, saveRhythm, withSlot, type PostingRhythm } from '../../lib/channel-care'
import { formatTimeOnly, localeTag, weekdayLabels } from '../../lib/dates'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { showToast } from '../Toast'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

const MINUTE = 60_000
/** Monday first; the server counts Sunday as 0. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

const atMinute = (minuteOfDay: number) => new Date(Date.UTC(2026, 0, 5, 0, minuteOfDay))

/** How often a channel posts, and at which times of the week. */
export function RhythmPanel({
    channelId,
    onSaved,
}: {
    readonly channelId: string
    readonly onSaved: () => void
}) {
    const { say, t, theme, locale, client, projectId, projectTimeZone, expireSession } = useApp()
    const load = useCallback(
        async () =>
            client === null || projectId === null ? null : getRhythm(client, projectId, channelId),
        [client, projectId, channelId]
    )
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.channelRhythm(projectId, channelId),
        load
    )
    const [draft, setDraft] = useState<PostingRhythm | null>(null)
    const [asking, setAsking] = useState<number | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // What is being typed is never replaced by an answer that comes later.
    useEffect(() => {
        if (query.data == null || draft !== null) return
        const { rules } = query.data
        setDraft({
            revision: rules?.revision ?? 0,
            timeZone: rules?.timeZone ?? projectTimeZone,
            dailyMax: rules?.dailyMax ?? null,
            weeklyMax: rules?.weeklyMax ?? null,
            minimumIntervalMs: rules?.minimumIntervalMs ?? null,
            slots: rules?.slots ?? [],
        })
    }, [query.data, draft, projectTimeZone])

    if (draft === null)
        return query.error === null ? (
            <LoadingRow label={say('cadence_loading')} />
        ) : (
            <ErrorBanner
                message={
                    isTimeoutError(query.error) ? t('request_timeout') : t('api_request_failed')
                }
                onRetry={() => void query.refresh()}
            />
        )
    const locked = busy || query.data?.canManage !== true
    const change = (next: Partial<PostingRhythm>) => {
        setError(null)
        setDraft({ ...draft, ...next })
    }

    function add(weekday: number, picked: Date | undefined) {
        if (picked === undefined || draft === null) return
        const minuteOfDay = picked.getUTCHours() * 60 + picked.getUTCMinutes()
        change({ slots: withSlot(draft.slots, { weekday, minuteOfDay }) })
    }

    function askTime(weekday: number) {
        if (Platform.OS !== 'android') {
            setAsking(current => (current === weekday ? null : weekday))
            return
        }
        DateTimePickerAndroid.open({
            value: atMinute(9 * 60),
            mode: 'time',
            timeZoneName: 'UTC',
            onChange: (event, picked) => {
                if (event.type === 'set') add(weekday, picked)
            },
        })
    }

    async function save() {
        if (client === null || projectId === null || draft === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await saveRhythm(client, projectId, channelId, draft)
            queryCache.invalidate(queryKeys.channels(projectId))
            showToast(say('automations_updated_message'))
            onSaved()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(t('pub_action_failed'))
        } finally {
            setBusy(false)
        }
    }

    const amount = (
        label: string,
        before: string,
        after: string,
        value: number | null,
        set: (value: number | null) => void
    ) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ color: theme.ink, fontFamily: fontFor(400, locale), fontSize: 15 }}>
                {before}
            </Text>
            <TextInput
                accessibilityLabel={label}
                value={value === null ? '' : String(value)}
                onChangeText={text => {
                    const digits = text.replaceAll(/\D/gu, '').slice(0, 5)
                    set(Number(digits) > 0 ? Number(digits) : null)
                }}
                editable={!locked}
                keyboardType="number-pad"
                placeholder="–"
                placeholderTextColor={theme.muted}
                style={{
                    width: 72,
                    minHeight: 44,
                    textAlign: 'center',
                    borderRadius: RADIUS_SM,
                    backgroundColor: theme.recessed,
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 16,
                    fontVariant: ['tabular-nums'],
                }}
            />
            <Text
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                }}>
                {after}
            </Text>
        </View>
    )
    // Any week will do: only the names of its days are read.
    const days = weekdayLabels(locale, 'UTC')
    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 15 }}>
            {text}
        </Text>
    )

    return (
        <View style={{ gap: 14 }}>
            {amount(
                say('cadence_daily'),
                say('cadence_at_most'),
                say('cadence_unit_day'),
                draft.dailyMax,
                dailyMax => change({ dailyMax })
            )}
            {amount(
                say('cadence_weekly'),
                say('cadence_at_most'),
                say('cadence_unit_week'),
                draft.weeklyMax,
                weeklyMax => change({ weeklyMax })
            )}
            {amount(
                say('cadence_spacing'),
                say('cadence_at_least'),
                say('cadence_unit_minutes'),
                draft.minimumIntervalMs === null
                    ? null
                    : Math.round(draft.minimumIntervalMs / MINUTE),
                minutes => change({ minimumIntervalMs: minutes === null ? null : minutes * MINUTE })
            )}
            <MutedText>{say('cadence_limits_hint')}</MutedText>
            {heading(say('slots_title'))}
            <View>
                {WEEK.map((weekday, index) => {
                    const day = days[index] ?? ''
                    const times = draft.slots.filter(slot => slot.weekday === weekday)
                    return (
                        <View key={weekday} style={{ gap: 6 }}>
                            <View
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 8,
                                    minHeight: 48,
                                }}>
                                <Text
                                    style={{
                                        width: 56,
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                    }}>
                                    {day}
                                </Text>
                                <View
                                    style={{
                                        flex: 1,
                                        flexDirection: 'row',
                                        flexWrap: 'wrap',
                                        gap: 6,
                                        paddingVertical: 4,
                                    }}>
                                    {times.map(({ minuteOfDay }) => {
                                        const clock = formatTimeOnly(
                                            locale,
                                            atMinute(minuteOfDay).getTime(),
                                            'UTC'
                                        )
                                        return (
                                            <Pressable
                                                key={minuteOfDay}
                                                accessibilityRole="button"
                                                accessibilityLabel={`${say('slots_remove_time', { day })}: ${clock}`}
                                                disabled={locked}
                                                onPress={() =>
                                                    change({
                                                        slots: draft.slots.filter(
                                                            slot =>
                                                                slot.weekday !== weekday ||
                                                                slot.minuteOfDay !== minuteOfDay
                                                        ),
                                                    })
                                                }
                                                style={({ pressed }) => ({
                                                    flexDirection: 'row',
                                                    alignItems: 'center',
                                                    gap: 6,
                                                    minHeight: 40,
                                                    paddingHorizontal: 10,
                                                    borderRadius: RADIUS_SM,
                                                    backgroundColor: theme.recessed,
                                                    opacity: pressed ? 0.7 : 1,
                                                })}>
                                                <Text
                                                    style={{
                                                        color: theme.ink,
                                                        fontFamily: fontFor(500, locale),
                                                        fontSize: 14,
                                                        fontVariant: ['tabular-nums'],
                                                    }}>
                                                    {clock}
                                                </Text>
                                                {locked ? null : (
                                                    <SolarIcon
                                                        name="close"
                                                        color={theme.muted}
                                                        size={12}
                                                    />
                                                )}
                                            </Pressable>
                                        )
                                    })}
                                </View>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${say('slots_add_time_short')}: ${day}`}
                                    disabled={locked}
                                    onPress={() => askTime(weekday)}
                                    style={({ pressed }) => ({
                                        width: 44,
                                        height: 44,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        opacity: locked ? 0.35 : pressed ? 0.6 : 1,
                                    })}>
                                    <SolarIcon name="plus" color={theme.ink} size={20} />
                                </Pressable>
                            </View>
                            {asking === weekday ? (
                                <DateTimePicker
                                    value={atMinute(9 * 60)}
                                    mode="time"
                                    locale={localeTag(locale)}
                                    timeZoneName="UTC"
                                    onChange={(_event, picked) => {
                                        setAsking(null)
                                        add(weekday, picked)
                                    }}
                                />
                            ) : null}
                        </View>
                    )
                })}
            </View>
            <MutedText>{`${say('cadence_timezone')} ${draft.timeZone}`}</MutedText>
            {error === null ? null : <ErrorBanner message={error} />}
            {query.data?.canManage === true ? (
                <ActionButton
                    label={say('common_save')}
                    loading={busy}
                    disabled={busy}
                    onPress={() => void save()}
                />
            ) : null}
        </View>
    )
}
