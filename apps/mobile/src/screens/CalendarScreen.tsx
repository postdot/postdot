import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'

import { SolarIcon } from '../components/Icon'
import { PostRowItem } from '../components/PostRowItem'
import { Menu } from '../components/primitives/Menu'
import { FilterSummary } from '../components/queue/FilterSummary'
import { PlanActions } from '../components/queue/PlanActions'
import { hasCardThumbnail } from '../components/queue/publication-card'
import { useFilterCatalog } from '../components/queue/use-filter-catalog'
import { LIST_END } from '../components/tabs/list-end'
import { ErrorBanner, LoadingRow, Screen } from '../components/ui'
import {
    getProjectMembership,
    isAuthenticationError,
    isTimeoutError,
    listAllPublications,
    listChannels,
} from '../lib/api'
import {
    buildWeekStrip,
    dayMarksForCells,
    parseDayKey,
    shiftDayKey,
    shiftMonthKey,
    todayKeyInTimeZone,
    type DayMark,
} from '../lib/calendar'
import {
    applyCalendarFilters,
    calendarFilterMenu,
    calendarFilterSummary,
    calendarState,
    NO_CALENDAR_FILTERS,
    readCalendarFilters,
    writeCalendarFilters,
    type CalendarFilters,
} from '../lib/calendar-filters'
import { listTakenTimes, takenOn, type TakenTime } from '../lib/channel-occupancy'
import { parseDateTimeLocal } from '../lib/date-time'
import {
    formatDay,
    formatLocaleNumber,
    formatMonth,
    formatTimeOnly,
    weekdayLabels,
} from '../lib/dates'
import type { MobileLocale } from '../lib/i18n'
import { formatList } from '../lib/list-format'
import { rowsByPost, type PostRow } from '../lib/post-rows'
import { queryKeys } from '../lib/query-cache'
import {
    buildMonthGrid,
    groupByDay,
    needsAttention,
    type MonthCell,
    type QueuePublication,
} from '../lib/queue'
import type { NamedOption } from '../lib/queue-filters'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor, type MobileTheme, RADIUS } from '../lib/theme'
import { usePlanChoice } from '../lib/use-plan-choice'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

export type CalendarViewMode = 'week' | 'month'

const EMPTY_ITEMS: readonly QueuePublication[] = []

const DAY_SQUARE = 32
const MONTH_DAY_SQUARE = 30
const STEP_BUTTON = 48

function selectionTick() {
    if (process.env.EXPO_OS !== 'web') {
        void Haptics.selectionAsync().catch(() => undefined)
    }
}

/**
 * One date stepper: the arrows and `Today` share a single bordered control,
 * so the header carries one date control and one view control instead of a
 * row of loose icon buttons (DESIGN.md, "a lone icon button among text
 * buttons"). Every segment is a full 48 dp target, the crisp control
 * corner is 4 px.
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
    const { locale, theme } = useApp()

    function segmentScale(pressed: boolean): number {
        return pressed ? 0.7 : 1
    }

    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'stretch',
                marginEnd: -12,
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
                        opacity: segmentScale(pressed),
                    })}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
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

/**
 * One day in the strip: the weekday over a crisp square, with a 12 × 2 rule
 * under it when work is planned. The rule turns red for a day holding a
 * failed publication, takes the accent when the day is selected, and stays
 * muted otherwise. No dots, no growing cell, no ring of chrome.
 */
function DayCell({
    cell,
    theme,
    locale,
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
    readonly locale: MobileLocale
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
                        fontFamily: fontFor(500, locale),
                        fontSize: 11,
                    }}>
                    {weekday}
                </Text>
            ) : null}
            <View
                style={{
                    width: square,
                    height: square,
                    borderRadius: RADIUS,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? theme.action : 'transparent',
                }}>
                <Text
                    style={{
                        color: selected ? theme.actionInk : isToday ? theme.accent : theme.ink,
                        fontFamily: fontFor(selected || isToday ? 600 : 400, locale),
                        fontSize: 14,
                        fontVariant: ['tabular-nums'],
                    }}>
                    {formatLocaleNumber(locale, cell.day)}
                </Text>
            </View>
            <View
                style={{
                    width: 12,
                    height: 2,
                    borderRadius: circle(2),
                    backgroundColor: mark === null ? 'transparent' : markColor,
                }}
            />
        </Pressable>
    )
}

/**
 * Time other projects take on the channels this one shares: to read, never to open, with no more
 * than the person may know of them.
 */
function TakenTimes({
    taken,
    channels,
}: {
    readonly taken: readonly TakenTime[]
    readonly channels: readonly NamedOption[]
}) {
    const { say, theme, locale, projectTimeZone } = useApp()
    if (taken.length === 0) return null
    return (
        <View style={{ paddingTop: 8 }}>
            {taken.map(({ channelId, at, project }, index) => {
                const occupied = say('calendar_occupied', {
                    channel: channels.find(({ id }) => id === channelId)?.name ?? '',
                })
                const text =
                    project === null
                        ? occupied
                        : formatList(locale, [project.title ?? occupied, project.name])
                return (
                    <View
                        key={`${channelId}:${at}:${index}`}
                        accessible
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 12,
                            minHeight: 44,
                            paddingHorizontal: 16,
                        }}>
                        <SolarIcon name="lock" color={theme.muted} size={16} />
                        <Text
                            numberOfLines={1}
                            style={{
                                flex: 1,
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                ...contentTextStyle(text),
                            }}>
                            {text}
                        </Text>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                fontVariant: ['tabular-nums'],
                            }}>
                            {formatTimeOnly(locale, at, projectTimeZone)}
                        </Text>
                    </View>
                )
            })}
        </View>
    )
}

export function CalendarScreen({
    day,
    viewMode,
}: {
    readonly day?: string | undefined
    readonly viewMode: CalendarViewMode
}) {
    const { t, say, client, projectId, theme, locale, rtl, projectTimeZone, expireSession } =
        useApp()
    const router = useRouter()
    // Computed per render, not memoized per zone: a calendar left open
    // across project-zone midnight must move its today highlight.
    const todayKey = todayKeyInTimeZone(Date.now(), projectTimeZone)
    const todayCivil = useMemo(() => parseDayKey(todayKey), [todayKey])
    const [anchorKey, setAnchorKey] = useState<string | null>(day ?? null)
    const selectedKey = anchorKey ?? todayKey
    const [selected, setSelected] = useState<QueuePublication | null>(null)
    const [filters, setFilters] = useState(() => readCalendarFilters(projectId))
    useEffect(() => setFilters(readCalendarFilters(projectId)), [projectId])
    const changeFilters = useCallback(
        (next: CalendarFilters) => {
            setFilters(next)
            writeCalendarFilters(projectId, next)
        },
        [projectId]
    )
    const catalog = useFilterCatalog()
    // A campaign that was deleted, or marketing turned off, must not hide the whole plan.
    const campaignId =
        catalog.campaigns?.some(({ id }) => id === filters.campaignId) === true
            ? filters.campaignId
            : null
    const membership = useCachedQuery(
        client === null || projectId === null || !filters.assignedToMe
            ? null
            : queryKeys.projectMembership(projectId),
        signal => getProjectMembership(client!, projectId!, signal)
    )
    const me = membership.data?.userId ?? null

    const selectedParts = useMemo(() => parseDayKey(selectedKey), [selectedKey])
    const viewCivil = useMemo(() => {
        if (selectedParts === null)
            return {
                year: todayCivil?.year ?? 2026,
                month: (todayCivil?.month ?? 12) - 1,
            }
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
    // One ranged read covers the grid, the week strip overflow (up to six
    // days past either grid edge), and the selected-day agenda: the pad is
    // wider than any cell the views can show, so no second full-project
    // load is needed to fill marks outside the visible month.
    const monthRange = useMemo(() => {
        const first = monthCells[0]?.timestamp ?? Date.now()
        const last = monthCells[monthCells.length - 1]?.timestamp ?? first
        return { from: first - 8 * 86_400_000, to: last + 8 * 86_400_000 }
    }, [monthCells])

    const loadMonth = useCallback(
        async (signal: AbortSignal): Promise<readonly QueuePublication[]> => {
            if (client === null || projectId === null) return []
            return listAllPublications(client, projectId, {
                from: monthRange.from,
                to: monthRange.to,
                sort: 'scheduled_asc',
                ...(campaignId === null ? {} : { campaignId }),
                signal,
            })
        },
        [client, projectId, monthRange, campaignId]
    )
    const calendar = useCachedQuery(
        projectId === null
            ? null
            : queryKeys.calendar(projectId, monthRange.from, monthRange.to, campaignId),
        loadMonth
    )
    const { refresh, revalidate } = calendar
    const everything = calendar.data ?? null
    const items = useMemo(
        () =>
            everything === null ? null : applyCalendarFilters(everything, filters, me, Date.now()),
        [everything, filters, me]
    )
    // Time others take on a shared channel is read beside the project's own plan.
    const channels = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId!, signal)
    ).data
    const sharesChannels = (channels ?? []).some(
        channel => (channel as { readonly shared?: boolean }).shared === true
    )
    const takenTimes = useCachedQuery(
        client === null || projectId === null || !sharesChannels
            ? null
            : queryKeys.takenTimes(projectId, monthRange.from, monthRange.to),
        () => listTakenTimes(client!, projectId!, monthRange)
    ).data
    const taken = useMemo(
        () => takenOn(takenTimes ?? [], selectedKey, projectTimeZone, filters.channelIds),
        [takenTimes, selectedKey, projectTimeZone, filters.channelIds]
    )
    const selectedItem =
        selected === null ? null : (everything?.find(item => item.id === selected.id) ?? selected)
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
    const selectedItems = byDay.get(selectedKey) ?? EMPTY_ITEMS
    const selectedDate = useMemo(() => {
        const parsed = parseDateTimeLocal(`${selectedKey}T12:00`, projectTimeZone)
        return typeof parsed === 'number' ? parsed : (visibleCells[0]?.timestamp ?? Date.now())
    }, [selectedKey, projectTimeZone, visibleCells])

    const labels = useMemo(() => weekdayLabels(locale, projectTimeZone), [locale, projectTimeZone])
    const isViewingToday = selectedKey === todayKey

    const rows = useMemo(() => rowsByPost(selectedItems), [selectedItems])

    const choice = usePlanChoice(projectId, everything)
    const {
        choosing,
        chosen,
        toggle: toggleChosen,
        start: startChoosing,
        stop: stopChoosing,
    } = choice
    const openPost = useCallback(
        (row: PostRow) => {
            if (choosing) toggleChosen(row)
            else setSelected(row.lead)
        },
        [choosing, toggleChosen]
    )
    const dayPostIds = useMemo(() => rows.map(({ postId }) => postId), [rows])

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

    // The strip turns like a page; a mostly vertical drag stays with the list.
    const swipe = Gesture.Pan()
        .activeOffsetX([-16, 16])
        .failOffsetY([-12, 12])
        .runOnJS(true)
        .onEnd(({ translationX, velocityX }) => {
            if (Math.abs(translationX) < 48 && Math.abs(velocityX) < 500) return
            selectionTick()
            step(translationX < 0 === !rtl ? 1 : -1)
        })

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
        ({ item: row }: LegendListRenderItemProps<PostRow>) => (
            <PostRowItem
                row={row}
                onPress={openPost}
                onLongPress={toggleChosen}
                chosen={chosen?.has(row.postId)}
                waiting={needsAttention(row.lead, Date.now())}
                clockOnly
            />
        ),
        [openPost, toggleChosen, chosen]
    )

    const dayIsEmpty = rows.length === 0
    const renderHeader = useCallback(
        () => (
            <View>
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        minHeight: 48,
                        paddingStart: 16,
                        paddingEnd: 2,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        style={{
                            flex: 1,
                            color: theme.muted,
                            fontFamily: fontFor(600, locale),
                            fontSize: 12,
                        }}>
                        {formatDay(locale, selectedDate, projectTimeZone)}
                    </Text>
                    {dayIsEmpty && !choosing ? null : (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={say('calendar_select')}
                            accessibilityState={{ selected: choosing }}
                            onPress={choosing ? stopChoosing : startChoosing}
                            style={({ pressed }) => ({
                                width: 48,
                                height: 48,
                                alignItems: 'center',
                                justifyContent: 'center',
                                opacity: pressed ? 0.6 : 1,
                            })}>
                            <SolarIcon
                                name="checkSquare"
                                color={choosing ? theme.accent : theme.muted}
                                size={20}
                            />
                        </Pressable>
                    )}
                </View>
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
            theme.muted,
            theme.accent,
            theme.border,
            say,
            dayIsEmpty,
            choosing,
            startChoosing,
            stopChoosing,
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
            <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 2 }}>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {t('calendar_no_posts')}
                </Text>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${t('calendar_schedule_post')}: ${formatDay(locale, selectedDate, projectTimeZone)}`}
                    onPress={() => {
                        selectionTick()
                        composeForDay(selectedKey)
                    }}
                    style={({ pressed }) => ({
                        alignSelf: 'flex-start',
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        minHeight: 44,
                        justifyContent: 'center',
                        opacity: pressed ? 0.7 : 1,
                    })}>
                    <SolarIcon name="plus" color={theme.accent} size={16} />
                    <Text
                        style={{
                            color: theme.accent,
                            fontFamily: fontFor(600, locale),
                            fontSize: 15,
                        }}>
                        {t('calendar_schedule_post')}
                    </Text>
                </Pressable>
            </View>
        )
    }, [items, selectedItems.length, theme, t, locale, selectedDate, projectTimeZone, selectedKey])

    const present = useMemo(
        () => new Set((everything ?? []).map(item => calendarState(item, Date.now()))),
        [everything]
    )
    const filterGroups = calendarFilterMenu({
        filters,
        present,
        catalog,
        locale,
        say,
        onChange: changeFilters,
    })
    const filterSummary = calendarFilterSummary({ ...filters, campaignId }, catalog, locale, say)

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
                            paddingTop: 4,
                            paddingBottom: 4,
                        }}>
                        <Text
                            accessibilityRole="header"
                            numberOfLines={1}
                            style={{
                                flex: 1,
                                minWidth: 0,
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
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
                        <Menu
                            label={
                                filterSummary === null
                                    ? say('filter_label')
                                    : formatList(locale, [say('filter_label'), filterSummary])
                            }
                            groups={filterGroups}
                            disabled={filterGroups.flat().length === 0}
                            style={{
                                width: 48,
                                height: 48,
                                marginEnd: -14,
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}>
                            <SolarIcon
                                name="sliders"
                                color={filterSummary === null ? theme.muted : theme.accent}
                                size={20}
                            />
                        </Menu>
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
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 11,
                                        paddingBottom: 2,
                                    }}>
                                    {label}
                                </Text>
                            ))}
                        </View>
                    ) : null}

                    <GestureDetector gesture={swipe}>
                        <View
                            style={{
                                flexDirection: 'row',
                                flexWrap: viewMode === 'month' ? 'wrap' : 'nowrap',
                                paddingHorizontal: 4,
                                paddingBottom: 4,
                            }}>
                            {visibleCells.map((cell, index) => {
                                const isSelected = cell.key === selectedKey
                                const trueCount = rowsByPost(
                                    byDay.get(cell.key) ?? EMPTY_ITEMS
                                ).length
                                return (
                                    <DayCell
                                        key={`${cell.key}-${index}`}
                                        cell={cell}
                                        theme={theme}
                                        locale={locale}
                                        selected={isSelected}
                                        isToday={cell.key === todayKey}
                                        mark={marks.get(cell.key) ?? null}
                                        weekday={
                                            viewMode === 'week' ? (labels[index] ?? null) : null
                                        }
                                        accessibilityLabel={dayAccessibilityLabel(cell, trueCount)}
                                        onPress={() => pickDay(cell.key)}
                                        width="14.2857%"
                                        square={viewMode === 'week' ? DAY_SQUARE : MONTH_DAY_SQUARE}
                                    />
                                )
                            })}
                        </View>
                    </GestureDetector>
                </View>

                {filterSummary === null ? null : (
                    <FilterSummary
                        text={filterSummary}
                        onClear={() => changeFilters(NO_CALENDAR_FILTERS)}
                    />
                )}

                <LegendList
                    data={rows}
                    extraData={chosen}
                    keyExtractor={(row: PostRow) => row.key}
                    getItemType={(row: PostRow) => (hasCardThumbnail(row.lead) ? 'media' : 'text')}
                    recycleItems
                    estimatedItemSize={68}
                    renderItem={renderRow}
                    ListHeaderComponent={renderHeader}
                    ListEmptyComponent={renderEmpty}
                    ListFooterComponent={<TakenTimes taken={taken} channels={catalog.channels} />}
                    contentContainerStyle={{ paddingBottom: LIST_END }}
                    refreshControl={
                        <RefreshControl
                            refreshing={calendar.isRefreshing}
                            onRefresh={() => void refresh()}
                            tintColor={theme.action}
                        />
                    }
                />
                {choosing ? (
                    <PlanActions
                        items={choice.items}
                        selection={choice.selection}
                        allChosen={!dayIsEmpty && dayPostIds.every(id => chosen?.has(id))}
                        onChooseAll={() => choice.toggleAll(dayPostIds)}
                        onDone={stopChoosing}
                    />
                ) : null}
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
