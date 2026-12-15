import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { SolarIcon } from '../components/Icon'
import { hasCardThumbnail } from '../components/queue/publication-card'
import { PublicationCard } from '../components/queue/PublicationCard'
import { ComposerFab } from '../components/tabs/ComposerFab'
import { ErrorBanner, LoadingRow, Screen } from '../components/ui'
import {
    isAuthenticationError,
    isTimeoutError,
    channelImageUrl,
    listAllPublications,
    listChannels,
} from '../lib/api'
import {
    buildWeekStrip,
    dayMarksForCells,
    parseDayKey,
    shiftDayKey,
    shiftMonthKey,
    type DayMark,
} from '../lib/calendar'
import { getZonedDateTimeParts, parseDateTimeLocal } from '../lib/date-time'
import { formatDay, formatMonth, weekdayLabels } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { buildMonthGrid, groupByDay, type MonthCell, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM, type MobileTheme } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

type CalendarViewMode = 'week' | 'month'

type AgendaRow =
    | { readonly kind: 'publication'; readonly key: string; readonly item: QueuePublication }
    | { readonly kind: 'unscheduledHeader'; readonly key: string }

const DAY_SQUARE = 32
const MONTH_DAY_SQUARE = 30
const STEP_BUTTON = 36
/** Space kept below the last row so the floating composer never covers it. */
const FAB_CLEARANCE = 88

function selectionTick() {
    if (process.env.EXPO_OS !== 'web') {
        void Haptics.selectionAsync().catch(() => undefined)
    }
}

/**
 * One date stepper: the arrows and `Today` share a single bordered control,
 * so the header carries one date control and one view control instead of a
 * row of loose icon buttons (DESIGN.md, "a lone icon button among text
 * buttons"). Arrows are 36 px, the crisp control corner is 4 px.
 */
function DateStepper({
    previousLabel,
    nextLabel,
    todayLabel,
    showToday,
    onPrevious,
    onNext,
    onToday,
    rtl,
}: {
    readonly previousLabel: string
    readonly nextLabel: string
    readonly todayLabel: string
    readonly showToday: boolean
    readonly onPrevious: () => void
    readonly onNext: () => void
    readonly onToday: () => void
    readonly rtl: boolean
}) {
    const { theme } = useApp()

    function segmentScale(pressed: boolean): number {
        return pressed ? 0.7 : 1
    }

    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'stretch',
                borderRadius: RADIUS_SM,
                borderWidth: 1,
                borderColor: theme.border,
                overflow: 'hidden',
            }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={previousLabel}
                onPress={() => {
                    selectionTick()
                    onPrevious()
                }}
                style={({ pressed }) => ({
                    width: STEP_BUTTON,
                    height: STEP_BUTTON,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: segmentScale(pressed),
                })}>
                <SolarIcon
                    name={rtl ? 'chevronRight' : 'chevronLeft'}
                    color={theme.ink}
                    size={18}
                />
            </Pressable>
            {showToday ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={todayLabel}
                    onPress={() => {
                        selectionTick()
                        onToday()
                    }}
                    style={({ pressed }) => ({
                        minHeight: STEP_BUTTON,
                        justifyContent: 'center',
                        paddingHorizontal: 10,
                        borderStartWidth: 1,
                        borderEndWidth: 1,
                        borderColor: theme.border,
                        opacity: segmentScale(pressed),
                    })}>
                    <Text style={{ color: theme.ink, fontFamily: fontFor(500), fontSize: 12 }}>
                        {todayLabel}
                    </Text>
                </Pressable>
            ) : null}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={nextLabel}
                onPress={() => {
                    selectionTick()
                    onNext()
                }}
                style={({ pressed }) => ({
                    width: STEP_BUTTON,
                    height: STEP_BUTTON,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: segmentScale(pressed),
                })}>
                <SolarIcon
                    name={rtl ? 'chevronLeft' : 'chevronRight'}
                    color={theme.ink}
                    size={18}
                />
            </Pressable>
        </View>
    )
}

/** `Week | Month`: something that switches how the same days are read. */
function ViewModeToggle({
    value,
    onChange,
    label,
    weekLabel,
    monthLabel,
}: {
    readonly value: CalendarViewMode
    readonly onChange: (value: CalendarViewMode) => void
    readonly label: string
    readonly weekLabel: string
    readonly monthLabel: string
}) {
    const { theme } = useApp()
    const options: readonly { readonly value: CalendarViewMode; readonly label: string }[] = [
        { value: 'week', label: weekLabel },
        { value: 'month', label: monthLabel },
    ]
    return (
        <View
            accessibilityRole="radiogroup"
            accessibilityLabel={label}
            style={{
                flexDirection: 'row',
                borderRadius: RADIUS_SM,
                borderWidth: 1,
                borderColor: theme.border,
                overflow: 'hidden',
            }}>
            {options.map(option => {
                const selected = option.value === value
                return (
                    <Pressable
                        key={option.value}
                        accessibilityRole="radio"
                        accessibilityLabel={option.label}
                        accessibilityState={{ selected }}
                        onPress={() => {
                            if (selected) return
                            selectionTick()
                            onChange(option.value)
                        }}
                        style={{
                            minHeight: 32,
                            justifyContent: 'center',
                            paddingHorizontal: 10,
                            backgroundColor: selected ? theme.selected : 'transparent',
                        }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: selected ? theme.ink : theme.muted,
                                fontFamily: fontFor(selected ? 600 : 500),
                                fontSize: 12,
                            }}>
                            {option.label}
                        </Text>
                    </Pressable>
                )
            })}
        </View>
    )
}

/**
 * One day in the strip: the weekday over a crisp square, with a 12 × 2 rule
 * under it when work is planned. The rule turns red for a day holding a
 * failed publication, takes the accent when the day is selected, and stays
 * muted otherwise. No dots, no growing cell, no ring of chrome.
 */
function DayCell({
    cell,
    theme,
    selected,
    isToday,
    mark,
    weekday,
    accessibilityLabel,
    onPress,
    width,
    square,
}: {
    readonly cell: MonthCell
    readonly theme: MobileTheme
    readonly selected: boolean
    readonly isToday: boolean
    readonly mark: DayMark | null
    readonly weekday: string | null
    readonly accessibilityLabel: string
    readonly onPress: () => void
    readonly width: number | `${number}%`
    readonly square: number
}) {
    const markColor = mark === 'failed' ? theme.danger : selected ? theme.accent : theme.muted
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ selected }}
            onPress={onPress}
            style={{
                width,
                alignItems: 'center',
                gap: 3,
                paddingVertical: 6,
                opacity: cell.inMonth ? 1 : 0.45,
            }}>
            {weekday !== null ? (
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(500),
                        fontSize: 11,
                    }}>
                    {weekday}
                </Text>
            ) : null}
            <View
                style={{
                    width: square,
                    height: square,
                    borderRadius: RADIUS_SM,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? theme.action : 'transparent',
                    borderWidth: isToday && !selected ? 1 : 0,
                    borderColor: theme.accent,
                }}>
                <Text
                    style={{
                        color: selected ? theme.actionInk : theme.ink,
                        fontFamily: fontFor(selected || isToday ? 600 : 400),
                        fontSize: 14,
                        fontVariant: ['tabular-nums'],
                    }}>
                    {cell.day}
                </Text>
            </View>
            <View
                style={{
                    width: 12,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: mark === null ? 'transparent' : markColor,
                }}
            />
        </Pressable>
    )
}

export function CalendarScreen() {
    const { t, client, projectId, theme, connection, locale, rtl, projectTimeZone, expireSession } =
        useApp()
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
    // Summaries carry no channel image: the agenda rows take the channel's
    // real profile picture from the shared channels list.
    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannels(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelList = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        loadChannels
    )
    const avatarByChannelId = useMemo(
        () =>
            new Map(
                (channelList.data ?? []).map(channel => [
                    channel.id,
                    channelAvatarSource({
                        channelId: channel.id,
                        imageUrl: channelImageUrl(channel),
                        serverUrl: connection?.serverUrl ?? null,
                        credentials: connection?.credentials ?? null,
                    }),
                ])
            ),
        [channelList.data, connection]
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
    const marks = useMemo(() => dayMarksForCells(visibleCells, byDay), [visibleCells, byDay])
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

    function composeForDay(key: string) {
        router.push({ pathname: '/compose', params: { date: key } })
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
                            backgroundColor: theme.background,
                            color: theme.muted,
                            fontFamily: fontFor(600),
                            fontSize: 12,
                            paddingHorizontal: 16,
                            paddingTop: 16,
                            paddingBottom: 8,
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: theme.border,
                        }}>
                        {t('calendar_unscheduled')}
                    </Text>
                )
            }
            return (
                <PublicationCard
                    item={row.item}
                    onPress={openPublication}
                    channelImageSource={avatarByChannelId.get(row.item.channelId) ?? null}
                />
            )
        },
        [theme.background, theme.muted, theme.border, t, openPublication, avatarByChannelId]
    )

    const renderHeader = useCallback(
        () => (
            <View>
                <Text
                    accessibilityRole="header"
                    style={{
                        backgroundColor: theme.background,
                        color: theme.muted,
                        fontFamily: fontFor(600),
                        fontSize: 12,
                        paddingHorizontal: 16,
                        paddingTop: 16,
                        paddingBottom: 8,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    {formatDay(locale, selectedDate, projectTimeZone)}
                </Text>
                {calendar.isLoading ? (
                    <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                        <LoadingRow label={t('common_loading')} />
                    </View>
                ) : null}
                {error !== null ? (
                    <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                        <ErrorBanner
                            message={
                                error === 'timeout'
                                    ? t('request_timeout')
                                    : t('calendar_load_failed')
                            }
                            onRetry={() => void refresh()}
                        />
                    </View>
                ) : null}
            </View>
        ),
        [
            theme.background,
            theme.muted,
            theme.border,
            locale,
            selectedDate,
            projectTimeZone,
            calendar.isLoading,
            error,
            t,
            refresh,
        ]
    )

    const renderEmpty = useCallback(() => {
        if (items === null || selectedItems.length > 0) return null
        return (
            <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${t('queue_empty_cta')}: ${formatDay(locale, selectedDate, projectTimeZone)}`}
                    onPress={() => {
                        selectionTick()
                        composeForDay(selectedKey)
                    }}
                    style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        minHeight: 52,
                        borderRadius: RADIUS_SM,
                        borderWidth: 1,
                        borderStyle: 'dashed',
                        borderColor: theme.border,
                        opacity: pressed ? 0.7 : 1,
                    })}>
                    <SolarIcon name="pen" color={theme.muted} size={16} />
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500),
                            fontSize: 14,
                        }}>
                        {t('queue_empty_cta')}
                    </Text>
                </Pressable>
            </View>
        )
    }, [items, selectedItems.length, theme, t, locale, selectedDate, projectTimeZone, selectedKey])

    const previousLabel =
        viewMode === 'week' ? t('calendar_week_previous') : t('calendar_month_previous')
    const nextLabel = viewMode === 'week' ? t('calendar_week_next') : t('calendar_month_next')

    return (
        <Screen>
            <View style={{ flex: 1 }}>
                {/* One surface for the month, its steps and the days below:
                    the strip is attached to the header, not floating in a
                    rounded card of its own. */}
                <View
                    style={{
                        backgroundColor: theme.surface,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingHorizontal: 16,
                            paddingTop: 12,
                            paddingBottom: 8,
                        }}>
                        <Text
                            accessibilityRole="header"
                            numberOfLines={1}
                            style={{
                                flex: 1,
                                minWidth: 0,
                                color: theme.ink,
                                fontFamily: fontFor(600),
                                fontSize: 16,
                            }}>
                            {formatMonth(locale, viewCivil.year, viewCivil.month)}
                        </Text>
                        <DateStepper
                            previousLabel={previousLabel}
                            nextLabel={nextLabel}
                            todayLabel={t('calendar_today')}
                            showToday={!isViewingToday}
                            rtl={rtl}
                            onPrevious={() => step(-1)}
                            onNext={() => step(1)}
                            onToday={() => setAnchorKey(null)}
                        />
                        <ViewModeToggle
                            value={viewMode}
                            onChange={setViewMode}
                            label={t('calendar_view_label')}
                            weekLabel={t('calendar_view_week')}
                            monthLabel={t('calendar_view_month')}
                        />
                    </View>

                    {viewMode === 'month' ? (
                        <View style={{ flexDirection: 'row', paddingHorizontal: 4 }}>
                            {labels.map(label => (
                                <Text
                                    key={label}
                                    numberOfLines={1}
                                    style={{
                                        width: '14.2857%',
                                        textAlign: 'center',
                                        color: theme.muted,
                                        fontFamily: fontFor(500),
                                        fontSize: 11,
                                        paddingBottom: 2,
                                    }}>
                                    {label}
                                </Text>
                            ))}
                        </View>
                    ) : null}

                    <View
                        style={{
                            flexDirection: 'row',
                            flexWrap: viewMode === 'month' ? 'wrap' : 'nowrap',
                            paddingHorizontal: 4,
                            paddingBottom: 4,
                        }}>
                        {visibleCells.map((cell, index) => {
                            const isSelected = cell.key === selectedKey
                            const trueCount = byDay.get(cell.key)?.length ?? 0
                            return (
                                <DayCell
                                    key={`${cell.key}-${index}`}
                                    cell={cell}
                                    theme={theme}
                                    selected={isSelected}
                                    isToday={cell.key === todayKey}
                                    mark={marks.get(cell.key) ?? null}
                                    weekday={viewMode === 'week' ? (labels[index] ?? null) : null}
                                    accessibilityLabel={dayAccessibilityLabel(cell, trueCount)}
                                    onPress={() => pickDay(cell.key)}
                                    width="14.2857%"
                                    square={viewMode === 'week' ? DAY_SQUARE : MONTH_DAY_SQUARE}
                                />
                            )
                        })}
                    </View>
                </View>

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
                    estimatedItemSize={68}
                    renderItem={renderRow}
                    ListHeaderComponent={renderHeader}
                    ListEmptyComponent={renderEmpty}
                    contentContainerStyle={{ paddingBottom: FAB_CLEARANCE }}
                    refreshControl={
                        <RefreshControl
                            refreshing={calendar.isRefreshing}
                            onRefresh={() => void refresh()}
                            tintColor={theme.action}
                        />
                    }
                />
            </View>

            <ComposerFab date={selectedKey} />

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
