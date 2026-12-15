import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, Text, View } from 'react-native'

import { SolarIcon, type IconName } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { SegmentedControl } from '../components/primitives/SegmentedControl'
import { hasCardThumbnail } from '../components/queue/publication-card'
import { PublicationCard } from '../components/queue/PublicationCard'
import { ErrorBanner, LoadingRow, Screen, TitleRow } from '../components/ui'
import { isAuthenticationError, isTimeoutError, listAllPublications } from '../lib/api'
import {
    buildWeekStrip,
    dotCountsForCells,
    parseDayKey,
    shiftDayKey,
    shiftMonthKey,
} from '../lib/calendar'
import { getZonedDateTimeParts, parseDateTimeLocal } from '../lib/date-time'
import { formatDay, formatMonth, weekdayLabels } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { buildMonthGrid, groupByDay, type MonthCell, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { fontFor, type MobileTheme } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

type CalendarViewMode = 'week' | 'month'

type AgendaRow =
    | { readonly kind: 'publication'; readonly key: string; readonly item: QueuePublication }
    | { readonly kind: 'unscheduledHeader'; readonly key: string }

function selectionTick() {
    if (process.env.EXPO_OS !== 'web') {
        void Haptics.selectionAsync().catch(() => undefined)
    }
}

function ChevronButton({
    icon,
    label,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => {
                selectionTick()
                onPress()
            }}
            style={({ pressed }) => ({
                width: 44,
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 999,
                backgroundColor: theme.raised,
                borderWidth: 1,
                borderColor: theme.border,
                opacity: pressed ? 0.75 : 1,
            })}>
            <SolarIcon name={icon} color={theme.foreground} size={20} />
        </Pressable>
    )
}

function DayDots({ count, color }: { readonly count: number; readonly color: string }) {
    return (
        <View
            style={{
                height: 6,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
            }}>
            {Array.from({ length: count }, (_, index) => (
                <View
                    key={index}
                    style={{ width: 5, height: 5, borderRadius: 999, backgroundColor: color }}
                />
            ))}
        </View>
    )
}

function DayNumber({
    cell,
    theme,
    selected,
    isToday,
}: {
    readonly cell: MonthCell
    readonly theme: MobileTheme
    readonly selected: boolean
    readonly isToday: boolean
}) {
    return (
        <View
            style={{
                width: 36,
                height: 36,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: selected ? theme.action : 'transparent',
                borderWidth: isToday && !selected ? 1.5 : 0,
                borderColor: theme.link,
            }}>
            <Text
                style={{
                    color: selected ? theme.actionForeground : theme.foreground,
                    fontFamily: fontFor(selected || isToday ? 600 : 400),
                    fontSize: 15,
                    fontVariant: ['tabular-nums'],
                }}>
                {cell.day}
            </Text>
        </View>
    )
}

export function CalendarScreen() {
    const { t, client, projectId, theme, locale, rtl, projectTimeZone, expireSession } = useApp()
    const router = useRouter()
    const todayCivil = useMemo(
        () => getZonedDateTimeParts(Date.now(), projectTimeZone),
        [projectTimeZone]
    )
    const pad = (part: number) => String(part).padStart(2, '0')
    const todayKey = `${todayCivil.year}-${pad(todayCivil.month)}-${pad(todayCivil.day)}`
    const [viewMode, setViewMode] = useState<CalendarViewMode>('week')
    const [anchorKey, setAnchorKey] = useState<string | null>(null)
    const selectedKey = anchorKey ?? todayKey
    const [selected, setSelected] = useState<QueuePublication | null>(null)

    const selectedParts = useMemo(() => parseDayKey(selectedKey), [selectedKey])
    const viewCivil = useMemo(() => {
        if (selectedParts === null) return { year: todayCivil.year, month: todayCivil.month - 1 }
        return { year: selectedParts.year, month: selectedParts.month - 1 }
    }, [selectedParts, todayCivil])
    const monthCells = useMemo(
        () => buildMonthGrid(viewCivil.year, viewCivil.month, projectTimeZone),
        [viewCivil, projectTimeZone]
    )
    const weekCells = useMemo(
        () => buildWeekStrip(selectedKey, projectTimeZone),
        [selectedKey, projectTimeZone]
    )
    const visibleCells = viewMode === 'week' ? weekCells : monthCells
    const monthRange = useMemo(() => {
        const first = monthCells[0]?.timestamp ?? Date.now()
        const last = monthCells[monthCells.length - 1]?.timestamp ?? first
        return { from: first - 86_400_000, to: last + 86_400_000 }
    }, [monthCells])

    const loadMonth = useCallback(
        async (signal: AbortSignal): Promise<readonly QueuePublication[]> => {
            if (client === null || projectId === null) return []
            const [ranged, all] = await Promise.all([
                listAllPublications(client, projectId, {
                    from: monthRange.from,
                    to: monthRange.to,
                    sort: 'scheduled_asc',
                    signal,
                }),
                listAllPublications(client, projectId, { signal }),
            ])
            const merged = new Map<string, QueuePublication>()
            for (const item of [...ranged, ...all]) merged.set(item.id, item)
            return [...merged.values()]
        },
        [client, projectId, monthRange]
    )
    const calendar = useCachedQuery(
        projectId === null ? null : queryKeys.calendar(projectId, monthRange.from, monthRange.to),
        loadMonth
    )
    const { refresh, revalidate } = calendar
    const items = calendar.data ?? null
    const selectedItem =
        selected === null ? null : (items?.find(item => item.id === selected.id) ?? selected)
    const error =
        calendar.error === null ? null : isTimeoutError(calendar.error) ? 'timeout' : 'error'

    useEffect(() => {
        if (isAuthenticationError(calendar.error)) void expireSession()
    }, [calendar.error, expireSession])

    const byDay = useMemo(
        () =>
            items === null
                ? new Map<string, readonly QueuePublication[]>()
                : groupByDay(items, projectTimeZone),
        [items, projectTimeZone]
    )
    const dots = useMemo(() => dotCountsForCells(visibleCells, byDay), [visibleCells, byDay])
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
        return typeof parsed === 'number' ? parsed : (visibleCells[0]?.timestamp ?? Date.now())
    }, [selectedKey, projectTimeZone, visibleCells])

    const labels = useMemo(() => weekdayLabels(locale, projectTimeZone), [locale, projectTimeZone])
    const isViewingToday = selectedKey === todayKey

    const rows = useMemo<readonly AgendaRow[]>(() => {
        const agenda: AgendaRow[] = selectedItems.map(item => ({
            kind: 'publication',
            key: item.id,
            item,
        }))
        if (unscheduled.length > 0) {
            agenda.push({ kind: 'unscheduledHeader', key: 'unscheduled-header' })
            for (const item of unscheduled) agenda.push({ kind: 'publication', key: item.id, item })
        }
        return agenda
    }, [selectedItems, unscheduled])

    const openPublication = useCallback((item: QueuePublication) => {
        setSelected(item)
    }, [])

    function pickDay(key: string) {
        if (key !== selectedKey) selectionTick()
        setAnchorKey(key)
    }

    function step(direction: 1 | -1) {
        setAnchorKey(current => {
            const from = current ?? todayKey
            return viewMode === 'week'
                ? shiftDayKey(from, direction * 7)
                : shiftMonthKey(from, direction)
        })
    }

    function dayAccessibilityLabel(cell: MonthCell, count: number): string {
        const parts = [
            formatDay(locale, cell.timestamp, projectTimeZone),
            ...(cell.key === todayKey ? [t('calendar_today')] : []),
            ...(count > 0 ? [`${count}`] : []),
        ]
        return parts.join(', ')
    }

    const renderRow = useCallback(
        ({ item: row }: LegendListRenderItemProps<AgendaRow>) => {
            if (row.kind === 'unscheduledHeader') {
                return (
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 15,
                            paddingTop: 8,
                            paddingBottom: 2,
                        }}>
                        {t('calendar_unscheduled')}
                    </Text>
                )
            }
            return <PublicationCard item={row.item} onPress={openPublication} />
        },
        [theme.foreground, t, openPublication]
    )

    const renderEmpty = useCallback(() => {
        if (items === null || rows.length > 0) return null
        return (
            <View
                style={{
                    alignItems: 'center',
                    paddingVertical: 40,
                    paddingHorizontal: 24,
                    gap: 12,
                }}>
                <SolarIcon name="calendarCheck" color={theme.mutedForeground} size={32} />
                <Text
                    accessibilityRole="header"
                    style={{
                        color: theme.foreground,
                        fontFamily: fontFor(600),
                        fontSize: 17,
                        textAlign: 'center',
                    }}>
                    {t('calendar_empty_day')}
                </Text>
                <ActionButton
                    label={t('queue_empty_cta')}
                    icon="pen"
                    onPress={() => router.navigate('/(tabs)/compose')}
                />
            </View>
        )
    }, [items, rows.length, theme.mutedForeground, theme.foreground, t, router])

    const renderHeader = useCallback(() => {
        const previousLabel =
            viewMode === 'week' ? t('calendar_week_previous') : t('calendar_month_previous')
        const nextLabel = viewMode === 'week' ? t('calendar_week_next') : t('calendar_month_next')
        return (
            <View style={{ gap: 14, paddingBottom: 16 }}>
                <TitleRow title={t('calendar_title')} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <ChevronButton
                        icon={rtl ? 'chevronRight' : 'chevronLeft'}
                        label={previousLabel}
                        onPress={() => step(-1)}
                    />
                    <Text
                        accessibilityRole="header"
                        style={{
                            flex: 1,
                            textAlign: 'center',
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 17,
                        }}>
                        {formatMonth(locale, viewCivil.year, viewCivil.month)}
                    </Text>
                    <ChevronButton
                        icon={rtl ? 'chevronLeft' : 'chevronRight'}
                        label={nextLabel}
                        onPress={() => step(1)}
                    />
                </View>
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        minHeight: 48,
                        gap: 12,
                    }}>
                    <View style={{ width: 208 }}>
                        <SegmentedControl
                            label={t('calendar_view_label')}
                            options={[
                                { value: 'week', label: t('calendar_view_week') },
                                { value: 'month', label: t('calendar_view_month') },
                            ]}
                            value={viewMode}
                            onChange={setViewMode}
                        />
                    </View>
                    {isViewingToday ? (
                        <View />
                    ) : (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('calendar_today')}
                            onPress={() => {
                                selectionTick()
                                setAnchorKey(null)
                            }}
                            style={({ pressed }) => ({
                                minHeight: 44,
                                justifyContent: 'center',
                                paddingHorizontal: 16,
                                borderRadius: 999,
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.raised,
                                opacity: pressed ? 0.75 : 1,
                            })}>
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(600),
                                    fontSize: 14,
                                }}>
                                {t('calendar_today')}
                            </Text>
                        </Pressable>
                    )}
                </View>

                <View
                    style={{
                        backgroundColor: theme.raised,
                        borderWidth: 1,
                        borderColor: theme.border,
                        borderRadius: 16,
                        borderCurve: 'continuous',
                        padding: 8,
                        gap: 2,
                    }}>
                    {viewMode === 'month' ? (
                        <View style={{ flexDirection: 'row' }}>
                            {labels.map(label => (
                                <Text
                                    key={label}
                                    style={{
                                        flex: 1,
                                        textAlign: 'center',
                                        color: theme.mutedForeground,
                                        fontFamily: fontFor(500),
                                        fontSize: 12,
                                        paddingVertical: 4,
                                    }}>
                                    {label}
                                </Text>
                            ))}
                        </View>
                    ) : null}
                    <View
                        style={
                            viewMode === 'week'
                                ? { flexDirection: 'row' }
                                : { flexDirection: 'row', flexWrap: 'wrap' }
                        }>
                        {visibleCells.map((cell, index) => {
                            const isSelected = cell.key === selectedKey
                            const isToday = cell.key === todayKey
                            const count = dots.get(cell.key) ?? 0
                            const trueCount = byDay.get(cell.key)?.length ?? 0
                            if (viewMode === 'week') {
                                return (
                                    <Pressable
                                        key={cell.key}
                                        accessibilityRole="button"
                                        accessibilityLabel={dayAccessibilityLabel(cell, trueCount)}
                                        accessibilityState={{ selected: isSelected }}
                                        onPress={() => pickDay(cell.key)}
                                        style={{
                                            flex: 1,
                                            alignItems: 'center',
                                            gap: 4,
                                            paddingVertical: 6,
                                            minHeight: 60,
                                        }}>
                                        <Text
                                            style={{
                                                color: isSelected
                                                    ? theme.foreground
                                                    : theme.mutedForeground,
                                                fontFamily: fontFor(isSelected ? 600 : 500),
                                                fontSize: 11,
                                            }}>
                                            {labels[index] ?? ''}
                                        </Text>
                                        <DayNumber
                                            cell={cell}
                                            theme={theme}
                                            selected={isSelected}
                                            isToday={isToday}
                                        />
                                        <DayDots count={count} color={theme.link} />
                                    </Pressable>
                                )
                            }
                            return (
                                <Pressable
                                    key={cell.key}
                                    accessibilityRole="button"
                                    accessibilityLabel={dayAccessibilityLabel(cell, trueCount)}
                                    accessibilityState={{ selected: isSelected }}
                                    onPress={() => pickDay(cell.key)}
                                    style={{
                                        width: '14.2857%',
                                        alignItems: 'center',
                                        gap: 2,
                                        paddingVertical: 4,
                                        minHeight: 48,
                                        opacity: cell.inMonth ? 1 : 0.4,
                                    }}>
                                    <DayNumber
                                        cell={cell}
                                        theme={theme}
                                        selected={isSelected}
                                        isToday={isToday}
                                    />
                                    <DayDots count={count} color={theme.link} />
                                </Pressable>
                            )
                        })}
                    </View>
                </View>

                {calendar.isLoading ? <LoadingRow label={t('common_loading')} /> : null}
                {error ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('calendar_load_failed')
                        }
                        onRetry={() => void refresh()}
                    />
                ) : null}

                <View style={{ gap: 6 }}>
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 15,
                        }}>
                        {formatDay(locale, selectedDate, projectTimeZone)}
                    </Text>
                    {selectedItems.length === 0 && unscheduled.length > 0 && items !== null ? (
                        <Text
                            style={{
                                color: theme.mutedForeground,
                                fontFamily: fontFor(),
                                fontSize: 14,
                            }}>
                            {t('calendar_empty_day')}
                        </Text>
                    ) : null}
                </View>
            </View>
        )
    }, [
        viewMode,
        t,
        theme,
        viewCivil,
        locale,
        rtl,
        labels,
        visibleCells,
        dots,
        selectedKey,
        todayKey,
        isViewingToday,
        calendar.isLoading,
        error,
        refresh,
        selectedDate,
        projectTimeZone,
        selectedItems.length,
        unscheduled.length,
        items,
        byDay,
    ])

    return (
        <Screen>
            <View style={{ flex: 1 }}>
                <LegendList
                    data={rows}
                    keyExtractor={(row: AgendaRow) => row.key}
                    getItemType={(row: AgendaRow) =>
                        row.kind === 'unscheduledHeader'
                            ? 'header'
                            : hasCardThumbnail(row.item)
                              ? 'media'
                              : 'text'
                    }
                    recycleItems
                    estimatedItemSize={132}
                    renderItem={renderRow}
                    ListHeaderComponent={renderHeader}
                    ListEmptyComponent={renderEmpty}
                    ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
                    contentContainerStyle={{
                        paddingHorizontal: 16,
                        paddingTop: 16,
                        paddingBottom: 24,
                    }}
                    refreshControl={
                        <RefreshControl
                            refreshing={calendar.isRefreshing}
                            onRefresh={() => void refresh()}
                            tintColor={theme.action}
                        />
                    }
                />
            </View>
            {selectedItem !== null ? (
                <PublicationSheet
                    key={selectedItem.id}
                    item={selectedItem}
                    onClose={() => setSelected(null)}
                    onChanged={revalidate}
                />
            ) : null}
        </Screen>
    )
}
