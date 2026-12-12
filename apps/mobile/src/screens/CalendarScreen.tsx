import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import {
    Card,
    EmptyState,
    ErrorBanner,
    IconButton,
    LoadingRow,
    MutedText,
    Screen,
    TitleRow,
} from '../components/ui'
import { isAuthenticationError, isTimeoutError, listAllPublications } from '../lib/api'
import { getZonedDateTimeParts, parseDateTimeLocal } from '../lib/date-time'
import { formatDateTime, formatDay, formatMonth, weekdayLabels } from '../lib/dates'
import { buildMonthGrid, groupByDay, publicationTitle, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { PublicationSheet } from './PublicationSheet'

export function CalendarScreen() {
    const { t, client, projectId, theme, locale, projectTimeZone, expireSession } = useApp()
    const todayCivil = useMemo(
        () => getZonedDateTimeParts(Date.now(), projectTimeZone),
        [projectTimeZone]
    )
    const pad = (part: number) => String(part).padStart(2, '0')
    const todayKey = `${todayCivil.year}-${pad(todayCivil.month)}-${pad(todayCivil.day)}`
    const [monthOffset, setMonthOffset] = useState(0)
    const [pickedKey, setPickedKey] = useState<string | null>(null)
    const selectedKey = pickedKey ?? todayKey
    const [items, setItems] = useState<readonly QueuePublication[] | null>(null)
    const [error, setError] = useState<'error' | 'timeout' | null>(null)
    const [refreshing, setRefreshing] = useState(false)
    const [selected, setSelected] = useState<QueuePublication | null>(null)
    const selectedItem =
        selected === null ? null : (items?.find(item => item.id === selected.id) ?? selected)

    const viewCivil = useMemo(() => {
        const shifted = new Date(Date.UTC(todayCivil.year, todayCivil.month - 1 + monthOffset, 1))
        return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() }
    }, [todayCivil, monthOffset])
    const cells = useMemo(
        () => buildMonthGrid(viewCivil.year, viewCivil.month, projectTimeZone),
        [viewCivil, projectTimeZone]
    )
    const byDay = useMemo(
        () =>
            items === null
                ? new Map<string, readonly QueuePublication[]>()
                : groupByDay(items, projectTimeZone),
        [items, projectTimeZone]
    )
    const unscheduled = useMemo(
        () =>
            (items ?? []).filter(
                item =>
                    item.scheduledAt === null &&
                    item.state !== 'published' &&
                    item.state !== 'cancelled'
            ),
        [items]
    )
    const selectedItems = byDay.get(selectedKey) ?? []
    const selectedDate = useMemo(() => {
        const parsed = parseDateTimeLocal(`${selectedKey}T12:00`, projectTimeZone)
        return typeof parsed === 'number' ? parsed : (cells[0]?.timestamp ?? Date.now())
    }, [selectedKey, projectTimeZone, cells])

    const load = useCallback(async (): Promise<boolean> => {
        if (client === null || projectId === null) return false
        const first = cells[0]?.timestamp ?? Date.now()
        const last = cells[cells.length - 1]?.timestamp ?? first
        try {
            const [ranged, all] = await Promise.all([
                listAllPublications(client, projectId, {
                    from: first - 86_400_000,
                    to: last + 86_400_000,
                    sort: 'scheduled_asc',
                }),
                listAllPublications(client, projectId),
            ])
            const merged = new Map<string, QueuePublication>()
            for (const item of [...ranged, ...all]) merged.set(item.id, item)
            setItems([...merged.values()])
            setError(null)
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return false
            }
            setError(isTimeoutError(caught) ? 'timeout' : 'error')
            return false
        }
    }, [client, projectId, cells, expireSession])

    useEffect(() => {
        void load()
    }, [load])

    async function refresh() {
        setRefreshing(true)
        await load()
        setRefreshing(false)
    }

    const labels = weekdayLabels(locale, projectTimeZone)

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => void refresh()}
                        tintColor={theme.action}
                    />
                }>
                <TitleRow title={t('calendar_title')} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <IconButton
                        icon="chevronLeft"
                        label={t('calendar_month_previous')}
                        onPress={() => setMonthOffset(value => value - 1)}
                    />
                    <Text
                        style={{
                            flex: 1,
                            textAlign: 'center',
                            color: theme.foreground,
                            fontFamily: 'HostGrotesk',
                            fontSize: 16,
                            fontWeight: '600',
                        }}>
                        {formatMonth(locale, viewCivil.year, viewCivil.month)}
                    </Text>
                    <IconButton
                        icon="chevronRight"
                        label={t('calendar_month_next')}
                        onPress={() => setMonthOffset(value => value + 1)}
                    />
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('calendar_today')}
                        onPress={() => {
                            setMonthOffset(0)
                            setPickedKey(null)
                        }}
                        style={{
                            minHeight: 40,
                            justifyContent: 'center',
                            paddingHorizontal: 12,
                            borderRadius: 3,
                            borderWidth: 1,
                            borderColor: theme.border,
                            backgroundColor: theme.raised,
                        }}>
                        <Text
                            style={{
                                color: theme.foreground,
                                fontFamily: 'HostGrotesk',
                                fontSize: 14,
                                fontWeight: '500',
                            }}>
                            {t('calendar_today')}
                        </Text>
                    </Pressable>
                </View>

                <View style={{ flexDirection: 'row' }}>
                    {labels.map(label => (
                        <Text
                            key={label}
                            style={{
                                flex: 1,
                                textAlign: 'center',
                                color: theme.mutedForeground,
                                fontFamily: 'HostGrotesk',
                                fontSize: 12,
                            }}>
                            {label}
                        </Text>
                    ))}
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    {cells.map(cell => {
                        const dayItems = byDay.get(cell.key) ?? []
                        const selected = cell.key === selectedKey
                        const isToday = cell.key === todayKey
                        return (
                            <Pressable
                                key={cell.key}
                                accessibilityRole="button"
                                accessibilityLabel={`${formatDay(locale, cell.timestamp, projectTimeZone)}${
                                    dayItems.length > 0 ? `, ${dayItems.length}` : ''
                                }`}
                                accessibilityState={{ selected }}
                                onPress={() => setPickedKey(cell.key)}
                                style={{
                                    width: '14.2857%',
                                    aspectRatio: 0.82,
                                    padding: 4,
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: selected ? theme.selected : theme.raised,
                                    opacity: cell.inMonth ? 1 : 0.45,
                                }}>
                                <Text
                                    style={{
                                        color: theme.foreground,
                                        fontFamily: 'HostGrotesk',
                                        fontSize: 13,
                                        fontWeight: isToday ? '700' : '400',
                                        textDecorationLine: isToday ? 'underline' : 'none',
                                    }}>
                                    {cell.day}
                                </Text>
                                <View style={{ flexDirection: 'row', gap: 2, marginTop: 2 }}>
                                    {dayItems.slice(0, 3).map(item => (
                                        <View
                                            key={item.id}
                                            style={{
                                                width: 6,
                                                height: 6,
                                                borderRadius: 3,
                                                backgroundColor: theme.link,
                                            }}
                                        />
                                    ))}
                                </View>
                            </Pressable>
                        )
                    })}
                </View>

                {items === null && !error ? <LoadingRow label={t('common_loading')} /> : null}
                {error ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('calendar_load_failed')
                        }
                        onRetry={() => void load()}
                    />
                ) : null}

                <View style={{ gap: 10 }}>
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.foreground,
                            fontFamily: 'HostGrotesk',
                            fontSize: 15,
                            fontWeight: '600',
                        }}>
                        {formatDay(locale, selectedDate, projectTimeZone)}
                    </Text>
                    {selectedItems.length === 0 ? (
                        <MutedText>{t('calendar_empty_day')}</MutedText>
                    ) : (
                        selectedItems.map(item => (
                            <AgendaRow key={item.id} item={item} onPress={setSelected} />
                        ))
                    )}
                </View>

                {unscheduled.length > 0 ? (
                    <View style={{ gap: 10 }}>
                        <Text
                            accessibilityRole="header"
                            style={{
                                color: theme.foreground,
                                fontFamily: 'HostGrotesk',
                                fontSize: 15,
                                fontWeight: '600',
                            }}>
                            {t('calendar_unscheduled')}
                        </Text>
                        {unscheduled.map(item => (
                            <AgendaRow key={item.id} item={item} onPress={setSelected} />
                        ))}
                    </View>
                ) : null}

                {items !== null && items.length === 0 ? (
                    <EmptyState
                        icon="calendar"
                        title={t('queue_empty_title')}
                        description={t('queue_empty_description')}
                    />
                ) : null}
            </ScrollView>
            {selectedItem !== null ? (
                <PublicationSheet
                    key={selectedItem.id}
                    item={selectedItem}
                    onClose={() => setSelected(null)}
                    onChanged={load}
                />
            ) : null}
        </Screen>
    )
}

function AgendaRow({
    item,
    onPress,
}: {
    readonly item: QueuePublication
    readonly onPress: (item: QueuePublication) => void
}) {
    const { theme, locale, projectTimeZone } = useApp()
    const heading = publicationTitle(item) || item.channelName
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${heading}, ${item.channelName}`}
            onPress={() => onPress(item)}
            style={({ pressed }: { pressed: boolean }) => ({ opacity: pressed ? 0.82 : 1 })}>
            <Card>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: 'HostGrotesk',
                        fontSize: 15,
                        fontWeight: '600',
                    }}
                    numberOfLines={2}>
                    {heading}
                </Text>
                <MutedText>
                    {item.channelName}
                    {item.scheduledAt !== null
                        ? ` · ${formatDateTime(locale, item.scheduledAt, projectTimeZone)}`
                        : ''}
                </MutedText>
            </Card>
        </Pressable>
    )
}
