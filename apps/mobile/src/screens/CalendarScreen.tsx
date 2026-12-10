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
import { listPublications } from '../lib/api'
import { formatDateTime, formatDay, formatMonth, weekdayLabels } from '../lib/dates'
import {
    buildMonthGrid,
    dayKey,
    groupByDay,
    publicationTitle,
    type QueuePublication,
} from '../lib/queue'
import { useApp } from '../lib/state'

export function CalendarScreen() {
    const { t, client, projectId, theme, locale } = useApp()
    const today = useMemo(() => new Date(), [])
    const [monthOffset, setMonthOffset] = useState(0)
    const [selectedKey, setSelectedKey] = useState<string>(dayKey(today.getTime()))
    const [items, setItems] = useState<readonly QueuePublication[] | null>(null)
    const [error, setError] = useState(false)
    const [refreshing, setRefreshing] = useState(false)

    const view = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1)
    const cells = useMemo(
        () => buildMonthGrid(view.getFullYear(), view.getMonth()),
        // view is derived from monthOffset and today, both stable within a month
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [monthOffset]
    )
    const byDay = useMemo(
        () => (items === null ? new Map<string, readonly QueuePublication[]>() : groupByDay(items)),
        [items]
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
        const [year, month, day] = selectedKey.split('-').map(Number)
        return new Date(year!, month! - 1, day!).getTime()
    }, [selectedKey])

    const load = useCallback(async () => {
        if (client === null || projectId === null) return
        try {
            const loaded = await listPublications(client, projectId)
            setItems(loaded)
            setError(false)
        } catch {
            setError(true)
        }
    }, [client, projectId])

    useEffect(() => {
        void load()
    }, [load])

    async function refresh() {
        setRefreshing(true)
        await load()
        setRefreshing(false)
    }

    const labels = weekdayLabels(locale)
    const todayKey = dayKey(today.getTime())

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
                            fontSize: 16,
                            fontWeight: '600',
                        }}>
                        {formatMonth(locale, view.getFullYear(), view.getMonth())}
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
                            setSelectedKey(todayKey)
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
                        <Text style={{ color: theme.foreground, fontSize: 14, fontWeight: '500' }}>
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
                                accessibilityLabel={`${formatDay(locale, cell.date.getTime())}${
                                    dayItems.length > 0 ? `, ${dayItems.length}` : ''
                                }`}
                                accessibilityState={{ selected }}
                                onPress={() => setSelectedKey(cell.key)}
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
                                        fontSize: 13,
                                        fontWeight: isToday ? '700' : '400',
                                        textDecorationLine: isToday ? 'underline' : 'none',
                                    }}>
                                    {cell.date.getDate()}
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
                    <ErrorBanner message={t('queue_load_failed')} onRetry={() => void load()} />
                ) : null}

                <View style={{ gap: 10 }}>
                    <Text style={{ color: theme.foreground, fontSize: 15, fontWeight: '600' }}>
                        {formatDay(locale, selectedDate)}
                    </Text>
                    {selectedItems.length === 0 ? (
                        <MutedText>{t('calendar_empty_day')}</MutedText>
                    ) : (
                        selectedItems.map(item => <AgendaRow key={item.id} item={item} />)
                    )}
                </View>

                {unscheduled.length > 0 ? (
                    <View style={{ gap: 10 }}>
                        <Text style={{ color: theme.foreground, fontSize: 15, fontWeight: '600' }}>
                            {t('calendar_unscheduled')}
                        </Text>
                        {unscheduled.map(item => (
                            <AgendaRow key={item.id} item={item} />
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
        </Screen>
    )
}

function AgendaRow({ item }: { readonly item: QueuePublication }) {
    const { theme, locale } = useApp()
    return (
        <Card>
            <Text
                style={{ color: theme.foreground, fontSize: 15, fontWeight: '600' }}
                numberOfLines={2}>
                {publicationTitle(item) || item.channelName}
            </Text>
            <MutedText>
                {item.channelName}
                {item.scheduledAt !== null ? ` · ${formatDateTime(locale, item.scheduledAt)}` : ''}
            </MutedText>
        </Card>
    )
}
