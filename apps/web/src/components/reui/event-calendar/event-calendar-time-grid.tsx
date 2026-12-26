// Title: Event Calendar Time Grid
// Description: Readable week and day views built on the headless calendar state.

'use client'

import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { ScrollArea } from '@postdot/ui/components/scroll-area'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { addDays, addMinutes, format } from 'date-fns'
import {
    Fragment,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent as ReactKeyboardEvent,
    type MouseEvent,
    type PointerEvent as ReactPointerEvent,
} from 'react'

import {
    EventCalendarViewContext,
    useEventCalendarDay,
    useEventCalendarNavigation,
    useEventCalendarOccurrences,
    useEventCalendarSelector,
    useEventCalendarSettings,
    useEventCalendarView,
    useEventCalendarViewConfig,
    useEventCalendarViewSettings,
} from '@/components/reui/event-calendar/event-calendar'
import { EventCalendarEvent } from '@/components/reui/event-calendar/event-calendar-event'
import {
    resolveOffDay,
    spansMultipleDays,
    toZoned,
    zonedStartOfDay,
} from '@/components/reui/event-calendar/event-calendar-lib'
import type {
    CalendarView,
    EventCalendarSegment,
} from '@/components/reui/event-calendar/event-calendar-types'
import {
    getFirstVisibleTimedOccurrence,
    getInitialTimeGridAnchor,
} from '@/lib/event-calendar-time-anchor'
import { createDateTimeFormatter, formatCivilCalendarDate, localizeDigits } from '@/lib/format'
import { isRtlDocument } from '@/lib/locale-direction'

// ADR-103 §7: a timeline's axis is linear, so every hour has the same height.
const SLOT_HEIGHT = '3.5rem'
const TIME_GUTTER_WIDTH = '3.5rem'
const DAY_COLUMN_MIN_WIDTH = 152
const DAY_COLUMN_MAX_WIDTH = 360
const DAY_COLUMN_RESIZE_STEP = 16
const MAX_VISIBLE_SLOT_EVENTS = 2

/** The part of the scroller that shows days: its box less the hours pinned at its start. */
function daysViewport(scroller: HTMLElement) {
    const box = scroller.getBoundingClientRect()
    const hours = scroller
        .querySelector('[data-slot="event-calendar-time-grid-gutter-header"]')
        ?.getBoundingClientRect()
    const rtl = getComputedStyle(scroller).direction === 'rtl'
    return {
        cells: Array.from(
            scroller.querySelectorAll<HTMLElement>(
                '[data-slot="event-calendar-time-grid-day-header"]'
            )
        ),
        left: rtl ? box.left : (hours?.right ?? box.left),
        right: rtl ? (hours?.left ?? box.right) : box.right,
        rtl,
    }
}

/** Bring one day to the start of the strip, next to the hours. */
function scrollDayToStart(scroller: HTMLElement, index: number, behavior?: ScrollBehavior) {
    const { cells, left, right, rtl } = daysViewport(scroller)
    const cell = cells[index]?.getBoundingClientRect()
    if (cell === undefined) return
    const offset = rtl ? cell.right - right : cell.left - left
    scroller.scrollTo({ behavior, left: scroller.scrollLeft + offset })
}

function partitionTimeSlotSegments<TData>(segments: readonly EventCalendarSegment<TData>[]): {
    readonly visible: readonly EventCalendarSegment<TData>[]
    readonly overflowCount: number
} {
    if (segments.length <= MAX_VISIBLE_SLOT_EVENTS) {
        return { visible: segments, overflowCount: 0 }
    }
    const visibleCount = MAX_VISIBLE_SLOT_EVENTS - 1
    return {
        visible: segments.slice(0, visibleCount),
        overflowCount: segments.length - visibleCount,
    }
}

interface EventCalendarTimeSlot {
    readonly endMinute: number
    readonly startMinute: number
}

interface EventCalendarTimeGridProps {
    readonly className?: string
    /** Stable consumer key used to remember the user's day-column widths. */
    readonly storageKey?: string
}

interface ColumnResizeState {
    readonly columnIndex: number
    readonly pointerId: number
    readonly startX: number
    readonly startWidths: number[]
    currentWidths: number[]
}

/**
 * The time grid is a publication schedule rather than an appointment editor.
 * Empty time slots are clickable and delegate to Postdot's new-publication flow;
 * event positioning and resizing stay read-only until they receive a separate
 * product decision.
 *
 * Every hour keeps a fixed linear height (ADR-103 §7). Up to two entries stack
 * full-width inside the slot; three or more collapse into the first entry plus
 * a "+N more" popover listing every entry in that hour so nothing overlaps or
 * bleeds into the next hour.
 */
function EventCalendarTimeGrid<TData = unknown>({
    className,
    storageKey,
}: EventCalendarTimeGridProps) {
    const { view } = useEventCalendarView()
    const { date, visibleRange } = useEventCalendarNavigation()
    const occurrences = useEventCalendarOccurrences<TData>()
    const settings = useEventCalendarSettings<TData>()
    const viewConfig = useEventCalendarViewConfig<TData>()
    const { effective } = useEventCalendarViewSettings()

    const days = useMemo(() => {
        const result: Date[] = []
        let cursor = zonedStartOfDay(visibleRange.start, settings.timeZone)

        while (cursor < visibleRange.end) {
            const isWeekend = settings.weekendDays.includes(
                toZoned(cursor, settings.timeZone).getDay()
            )
            if (view === 'day' || effective.weekends || !isWeekend) result.push(cursor)
            cursor = zonedStartOfDay(
                addDays(toZoned(cursor, settings.timeZone), 1),
                settings.timeZone
            )
        }

        return result
    }, [effective.weekends, settings.timeZone, settings.weekendDays, view, visibleRange])

    const startHour = Math.max(0, Math.min(23, settings.dayStartHour))
    const endHour = Math.max(startHour + 1, Math.min(24, settings.dayEndHour))
    const interval = Math.max(15, Math.min(60, settings.slotDuration))
    const startMinute = startHour * 60
    const endMinute = endHour * 60
    const timeSlots = useMemo<EventCalendarTimeSlot[]>(
        () =>
            Array.from({ length: Math.ceil((endMinute - startMinute) / interval) }, (_, index) => {
                const slotStart = startMinute + index * interval
                return {
                    startMinute: slotStart,
                    endMinute: Math.min(endMinute, slotStart + interval),
                }
            }),
        [endMinute, interval, startMinute]
    )
    const timeGridRef = useRef<HTMLDivElement | null>(null)
    const scrollRef = useRef<HTMLDivElement | null>(null)
    // A week is seven columns wide. On a page too narrow for all of them the grid pans, and
    // the pager says where the person is and moves one day at a time, so every day is
    // reachable without guessing that a hidden edge can be dragged (QA1B-3).
    const [strip, setStrip] = useState<{
        readonly end: number
        readonly start: number
        readonly total: number
    } | null>(null)
    const firstVisibleTimedOccurrence = useMemo(
        () => getFirstVisibleTimedOccurrence(occurrences, visibleRange),
        [occurrences, visibleRange.end, visibleRange.start]
    )
    const initialTimeAnchor = useMemo(
        () =>
            getInitialTimeGridAnchor({
                endHour,
                interval,
                occurrences,
                startHour,
                timeZone: settings.timeZone,
                visibleRange,
            }),
        [
            endHour,
            interval,
            occurrences,
            settings.timeZone,
            startHour,
            visibleRange.end,
            visibleRange.start,
        ]
    )
    const appliedTimeAnchor = useRef<string | null>(null)
    const timeAnchorKey = [
        view,
        visibleRange.start.getTime(),
        visibleRange.end.getTime(),
        firstVisibleTimedOccurrence === undefined ? 'empty' : 'data',
    ].join(':')

    useLayoutEffect(() => {
        if (view !== 'week' && view !== 'day') return
        if (appliedTimeAnchor.current === timeAnchorKey) return

        if (firstVisibleTimedOccurrence === undefined) {
            appliedTimeAnchor.current = timeAnchorKey
            return
        }

        if (typeof window === 'undefined') return

        let frameId: number | null = null
        let attempts = 0
        const applyAnchor = () => {
            frameId = null
            attempts += 1

            const root = timeGridRef.current
            if (root === null) {
                if (attempts < 3) frameId = window.requestAnimationFrame(applyAnchor)
                return
            }

            const target = root.querySelector<HTMLElement>(
                `[data-slot="event-calendar-time-slot"][data-time="${formatTimeSlot(initialTimeAnchor)}"]`
            )
            const scroller = findVerticalScroller(root)
            if (target === null || scroller === null) {
                if (attempts < 3) frameId = window.requestAnimationFrame(applyAnchor)
                return
            }

            const targetRect = target.getBoundingClientRect()
            const scrollerRect = scroller.getBoundingClientRect()
            const header =
                scroller.dataset.scrollMode === 'contained'
                    ? root.querySelector<HTMLElement>(
                          '[data-slot="event-calendar-time-grid-header"]'
                      )
                    : null
            const stickyHeaderHeight = header?.getBoundingClientRect().height ?? 0
            const desiredScrollTop =
                scroller.scrollTop + targetRect.top - scrollerRect.top - stickyHeaderHeight
            const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
            scroller.scrollTop = Math.min(maxScrollTop, Math.max(0, desiredScrollTop))
            appliedTimeAnchor.current = timeAnchorKey
        }

        // The time-grid rows can grow after their first paint when event content
        // and persisted column widths settle. Measure after those layout passes,
        // while still applying the anchor only once for this view/range.
        frameId = window.requestAnimationFrame(() => {
            frameId = window.requestAnimationFrame(applyAnchor)
        })

        return () => {
            if (frameId !== null) window.cancelAnimationFrame(frameId)
        }
    }, [firstVisibleTimedOccurrence, initialTimeAnchor, timeAnchorKey, view])
    const dateFormatter = useMemo(
        () =>
            createDateTimeFormatter(settings.locale?.code ?? 'en-US', {
                day: 'numeric',
                month: view === 'day' ? 'long' : 'short',
                timeZone: settings.timeZone,
                weekday: view === 'day' ? 'long' : 'short',
            }),
        [settings.locale?.code, settings.timeZone, view]
    )
    const hasAllDayEvents = occurrences.some(
        occurrence => occurrence.allDay || spansMultipleDays(occurrence, settings.timeZone)
    )
    const columnStorageKey =
        storageKey === undefined
            ? undefined
            : `postdot:event-calendar:day-widths:v1:${storageKey}:${view}`
    const [columnWidths, setColumnWidths] = useState<number[] | null>(null)
    const resizeState = useRef<ColumnResizeState | null>(null)
    const resizeCleanup = useRef<(() => void) | null>(null)

    useEffect(() => {
        setColumnWidths(readColumnWidths(columnStorageKey, days.length))
        resizeCleanup.current?.()
        resizeState.current = null
    }, [columnStorageKey, days.length])

    useEffect(
        () => () => {
            resizeCleanup.current?.()
        },
        []
    )

    const renderedColumnWidths = useCallback((target: HTMLElement) => {
        const header = target.closest<HTMLElement>('[data-slot="event-calendar-time-grid-header"]')
        if (header === null) return []
        return Array.from(
            header.querySelectorAll<HTMLElement>(
                '[data-slot="event-calendar-time-grid-day-header"]'
            ),
            cell => Math.round(cell.getBoundingClientRect().width)
        )
    }, [])

    const widthsForInteraction = useCallback(
        (target: HTMLElement) => {
            const widths = columnWidths ?? renderedColumnWidths(target)
            return widths.length === days.length ? widths : null
        },
        [columnWidths, days.length, renderedColumnWidths]
    )

    const persistColumnWidths = useCallback(
        (widths: number[]) => {
            setColumnWidths(widths)
            if (columnStorageKey === undefined || typeof window === 'undefined') return
            try {
                window.localStorage.setItem(columnStorageKey, JSON.stringify(widths))
            } catch {
                // A blocked or full localStorage must not make resizing fail.
            }
        },
        [columnStorageKey]
    )

    const beginColumnResize = useCallback(
        (columnIndex: number, event: ReactPointerEvent<HTMLButtonElement>) => {
            event.preventDefault()
            event.stopPropagation()
            const widths = widthsForInteraction(event.currentTarget)
            if (widths === null || columnIndex >= widths.length - 1) return
            resizeCleanup.current?.()
            resizeState.current = {
                columnIndex,
                currentWidths: widths,
                pointerId: event.pointerId,
                startWidths: widths,
                startX: event.clientX,
            }
            setColumnWidths(current => current ?? widths)

            // The separator is only 8px wide; keep the gesture alive after the
            // pointer leaves it without relying on a fragile pointer capture.
            const onPointerMove = (moveEvent: globalThis.PointerEvent) => {
                const state = resizeState.current
                if (state === null || state.pointerId !== moveEvent.pointerId) return
                const nextWidths = resizeColumn(
                    state.startWidths,
                    state.columnIndex,
                    moveEvent.clientX - state.startX
                )
                state.currentWidths = nextWidths
                setColumnWidths(nextWidths)
            }
            const onPointerEnd = (endEvent: globalThis.PointerEvent) => {
                const state = resizeState.current
                if (state === null || state.pointerId !== endEvent.pointerId) return
                persistColumnWidths(state.currentWidths)
                window.removeEventListener('pointermove', onPointerMove)
                window.removeEventListener('pointerup', onPointerEnd)
                window.removeEventListener('pointercancel', onPointerEnd)
                resizeCleanup.current = null
                resizeState.current = null
            }
            window.addEventListener('pointermove', onPointerMove)
            window.addEventListener('pointerup', onPointerEnd)
            window.addEventListener('pointercancel', onPointerEnd)
            resizeCleanup.current = () => {
                window.removeEventListener('pointermove', onPointerMove)
                window.removeEventListener('pointerup', onPointerEnd)
                window.removeEventListener('pointercancel', onPointerEnd)
            }
        },
        [persistColumnWidths, widthsForInteraction]
    )

    const keyColumnResize = useCallback(
        (columnIndex: number, event: ReactKeyboardEvent<HTMLButtonElement>) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            const widths = widthsForInteraction(event.currentTarget)
            if (widths === null || columnIndex >= widths.length - 1) return
            const growKey = isRtlDocument() ? 'ArrowLeft' : 'ArrowRight'
            const delta =
                event.key === 'Home'
                    ? DAY_COLUMN_MIN_WIDTH - (widths[columnIndex] ?? DAY_COLUMN_MIN_WIDTH)
                    : event.key === 'End'
                      ? DAY_COLUMN_MAX_WIDTH - (widths[columnIndex] ?? DAY_COLUMN_MIN_WIDTH)
                      : event.key === growKey
                        ? DAY_COLUMN_RESIZE_STEP
                        : -DAY_COLUMN_RESIZE_STEP
            persistColumnWidths(resizeColumn(widths, columnIndex, delta))
        },
        [persistColumnWidths, widthsForInteraction]
    )

    // Which day columns the scroller shows. Null while all of them fit, so a page that
    // already holds the whole week gains no extra control.
    const measureStrip = useCallback(() => {
        const scroller = scrollRef.current
        if (scroller === null) return
        const { cells, left, right } = daysViewport(scroller)
        const visible = cells.filter(cell => {
            const rect = cell.getBoundingClientRect()
            return rect.right > left + 1 && rect.left < right - 1
        })
        if (scroller.scrollWidth - scroller.clientWidth <= 1 || visible.length === cells.length) {
            setStrip(current => (current === null ? current : null))
            return
        }
        const start = cells.indexOf(visible[0]!) + 1
        const end = cells.indexOf(visible[visible.length - 1]!) + 1
        setStrip(current =>
            current !== null && current.start === start && current.end === end
                ? current
                : { end, start, total: cells.length }
        )
    }, [])

    useLayoutEffect(() => {
        const scroller = scrollRef.current
        if (scroller === null) return
        measureStrip()
        const observer = new ResizeObserver(measureStrip)
        observer.observe(scroller)
        return () => observer.disconnect()
    }, [days.length, measureStrip, view])

    // A strip that cannot hold the week opens on the day the calendar is at, today unless the
    // person went elsewhere, instead of always on Monday.
    const anchorDay = days.findLastIndex(day => day.getTime() <= date.getTime())
    const anchorDayTime = days[anchorDay]?.getTime()
    useLayoutEffect(() => {
        const scroller = scrollRef.current
        if (scroller === null || anchorDayTime === undefined) return
        const { cells, left, right } = daysViewport(scroller)
        const cell = cells[anchorDay]?.getBoundingClientRect()
        // A week that already shows this day keeps its first days in view.
        if (cell === undefined || (cell.left >= left - 1 && cell.right <= right + 1)) return
        scrollDayToStart(scroller, anchorDay, 'instant')
    }, [anchorDay, anchorDayTime, view])

    // One day at a time, aligned to the start of the strip, so the pager is predictable.
    const pageStrip = (direction: -1 | 1) => {
        const scroller = scrollRef.current
        if (scroller === null) return
        const { cells, left, right, rtl } = daysViewport(scroller)
        const first = cells.findIndex(cell => {
            const rect = cell.getBoundingClientRect()
            return rtl ? rect.right <= right + 1 : rect.left >= left - 1
        })
        scrollDayToStart(scroller, Math.min(cells.length - 1, Math.max(0, first + direction)))
    }

    if (view !== 'week' && view !== 'day') return null

    const gridTemplateColumns =
        columnWidths?.length === days.length
            ? `var(--ec-gutter-width) ${columnWidths.map(width => `${width}px`).join(' ')}`
            : `var(--ec-gutter-width) repeat(${Math.max(1, days.length)}, minmax(var(--ec-day-column-min-width), 1fr))`

    return (
        <EventCalendarViewContext.Provider value={{ view }}>
            <div
                className={className}
                data-slot="event-calendar-time-grid"
                data-view={view}
                ref={timeGridRef}
                style={
                    {
                        '--ec-gutter-width': TIME_GUTTER_WIDTH,
                        '--ec-day-column-min-width': '9.5rem',
                        '--ec-slot-min-height': SLOT_HEIGHT,
                    } as CSSProperties
                }>
                {strip === null ? null : (
                    <div
                        className="mb-1 flex items-center justify-end gap-1"
                        data-slot="event-calendar-time-grid-pager">
                        <IconButton
                            disabled={strip.start <= 1}
                            label={settings.i18n.labels.stripEarlier}
                            onClick={() => pageStrip(-1)}
                            size="icon-sm"
                            variant="ghost">
                            <AltArrowLeftIcon aria-hidden="true" />
                        </IconButton>
                        <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
                            {`${strip.start}–${strip.end} / ${strip.total}`}
                        </span>
                        <IconButton
                            disabled={strip.end >= strip.total}
                            label={settings.i18n.labels.stripLater}
                            onClick={() => pageStrip(1)}
                            size="icon-sm"
                            variant="ghost">
                            <AltArrowRightIcon aria-hidden="true" />
                        </IconButton>
                    </div>
                )}
                <div
                    className={
                        viewConfig.scrollMode === 'contained'
                            ? 'max-h-[min(70vh,48rem)] touch-pan-x touch-pan-y overflow-auto overscroll-x-contain select-none'
                            : 'touch-pan-x overflow-x-auto overscroll-x-contain select-none'
                    }
                    data-scroll-mode={viewConfig.scrollMode}
                    data-slot="event-calendar-time-grid-scroll"
                    onScroll={measureStrip}
                    ref={scrollRef}
                    // What takes the focus scrolls beside the pinned hours, not underneath them.
                    style={{ scrollPaddingInlineStart: 'var(--ec-gutter-width)' }}>
                    <div className="overflow-visible pb-1">
                        {/* The columns decide the width; a phone pans them instead of
                            squeezing seven days into 390 px (QA1B-3). */}
                        <div className={view === 'week' ? 'w-max min-w-full' : undefined}>
                            <div
                                className={[
                                    'grid gap-0.5',
                                    viewConfig.scrollMode === 'contained'
                                        ? 'sticky top-0 z-30 bg-surface-inset'
                                        : '',
                                ].join(' ')}
                                data-slot="event-calendar-time-grid-header"
                                style={{ gridTemplateColumns }}>
                                <div
                                    aria-hidden="true"
                                    className="sticky start-0 z-40 rounded-md bg-surface-inset"
                                    data-slot="event-calendar-time-grid-gutter-header"
                                />
                                {days.map((day, columnIndex) => (
                                    <EventCalendarTimeGridDayHeader<TData>
                                        columnCount={days.length}
                                        columnIndex={columnIndex}
                                        dateFormatter={dateFormatter}
                                        day={day}
                                        key={day.getTime()}
                                        onColumnResizeKeyDown={keyColumnResize}
                                        onColumnResizeStart={beginColumnResize}
                                        columnWidth={columnWidths?.[columnIndex]}
                                        view={view}
                                    />
                                ))}
                            </div>

                            {hasAllDayEvents ? (
                                <div
                                    className="mt-1 grid gap-0.5"
                                    data-slot="event-calendar-time-grid-all-day"
                                    style={{ gridTemplateColumns }}>
                                    <div className="sticky start-0 z-30 flex min-h-9 items-center justify-end bg-surface-inset px-2 text-[0.6875rem] text-muted-foreground">
                                        {settings.i18n.labels.allDay}
                                    </div>
                                    {days.map(day => (
                                        <EventCalendarTimeGridAllDayCell<TData>
                                            day={day}
                                            key={day.getTime()}
                                        />
                                    ))}
                                </div>
                            ) : null}

                            <div
                                className="relative mt-1 grid auto-rows-min gap-0.5"
                                data-slot="event-calendar-time-grid-body"
                                style={{ gridTemplateColumns }}>
                                {/* One marker per day column, spanning every hour: the drag
                                    engine maps a pointer to a day through these, so a move in
                                    this grid proposes the time under the pointer instead of
                                    nothing at all (QA 0.8.0 P4). Month cells are the same
                                    contract with `data-ec-day` alone. Out of flow on purpose:
                                    a placed grid item would claim the cells the hour rows
                                    auto-place into and shift every entry by a column. */}
                                <div
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-0 grid gap-0.5"
                                    data-slot="event-calendar-time-grid-columns"
                                    style={{ gridTemplateColumns }}>
                                    {days.map((day, columnIndex) => (
                                        <div
                                            data-ec-bounds-end={endMinute}
                                            data-ec-bounds-start={startMinute}
                                            data-ec-day={zonedStartOfDay(
                                                day,
                                                settings.timeZone
                                            ).getTime()}
                                            key={`ec-column-${day.getTime()}`}
                                            style={{ gridColumn: columnIndex + 2 }}
                                        />
                                    ))}
                                </div>
                                {timeSlots.map(slot => (
                                    <Fragment key={slot.startMinute}>
                                        <EventCalendarTimeGutterSlot<TData>
                                            day={days[0] ?? visibleRange.start}
                                            slot={slot}
                                        />
                                        {days.map(day => (
                                            <EventCalendarTimeGridSlot<TData>
                                                boundsEndMin={endMinute}
                                                boundsStartMin={startMinute}
                                                day={day}
                                                key={`${day.getTime()}-${slot.startMinute}`}
                                                slot={slot}
                                                view={view}
                                            />
                                        ))}
                                    </Fragment>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </EventCalendarViewContext.Provider>
    )
}

function EventCalendarTimeGridDayHeader<TData>({
    columnCount,
    columnIndex,
    dateFormatter,
    day,
    onColumnResizeKeyDown,
    onColumnResizeStart,
    columnWidth,
    view,
}: {
    readonly columnCount: number
    readonly columnIndex: number
    readonly dateFormatter: Intl.DateTimeFormat
    readonly day: Date
    readonly onColumnResizeKeyDown: (
        columnIndex: number,
        event: ReactKeyboardEvent<HTMLButtonElement>
    ) => void
    readonly onColumnResizeStart: (
        columnIndex: number,
        event: ReactPointerEvent<HTMLButtonElement>
    ) => void
    readonly columnWidth?: number
    readonly view: CalendarView
}) {
    const settings = useEventCalendarSettings<TData>()
    const viewConfig = useEventCalendarViewConfig<TData>()
    const { isToday, isOutside } = useEventCalendarDay<TData>(day)
    const resizeLabel = settings.i18n.labels.resizeColumn(dateFormatter.format(day))

    return (
        <div
            aria-label={dateFormatter.format(day)}
            className={[
                'relative min-w-0 rounded-md px-3 py-2 text-center font-medium',
                // One or the other: together, the muted color won and today was hard to read.
                isToday ? 'bg-primary/10 text-foreground' : 'bg-muted/70 text-muted-foreground',
                isOutside ? 'opacity-60' : '',
                viewConfig.todayClassName ?? '',
            ].join(' ')}
            data-slot="event-calendar-time-grid-day-header"
            // The columns are lists of slots, not a table: a header cell would name nothing.
            role="group">
            <span className="block min-w-0 truncate">
                {viewConfig.renderDayHeader?.({ day, view, isToday }) ?? dateFormatter.format(day)}
            </span>
            {columnIndex < columnCount - 1 && (
                <button
                    aria-label={resizeLabel}
                    aria-orientation="vertical"
                    aria-valuemax={DAY_COLUMN_MAX_WIDTH}
                    aria-valuemin={DAY_COLUMN_MIN_WIDTH}
                    aria-valuenow={Math.round(columnWidth ?? DAY_COLUMN_MIN_WIDTH)}
                    className="absolute inset-y-1 -end-1 z-20 flex w-2 cursor-col-resize touch-none items-center justify-center rounded-sm opacity-0 transition-opacity hover:bg-foreground/10 hover:opacity-100 focus-visible:bg-foreground/10 focus-visible:opacity-100 focus-visible:outline-none"
                    data-slot="event-calendar-time-grid-column-resize"
                    onKeyDown={event => onColumnResizeKeyDown(columnIndex, event)}
                    onPointerDown={event => onColumnResizeStart(columnIndex, event)}
                    role="separator"
                    type="button">
                    <span aria-hidden="true" className="h-5 w-px bg-foreground/20" />
                </button>
            )}
        </div>
    )
}

function EventCalendarTimeGridAllDayCell<TData>({ day }: { readonly day: Date }) {
    const settings = useEventCalendarSettings<TData>()
    const viewConfig = useEventCalendarViewConfig<TData>()
    const { segments, isToday, isOutside } = useEventCalendarDay<TData>(day)
    const { effective } = useEventCalendarViewSettings()
    const isOff = resolveOffDay(
        day,
        settings.timeZone,
        effective.offDays
            ? typeof viewConfig.offDays === 'object'
                ? viewConfig.offDays
                : true
            : false,
        settings.weekendDays
    )
    const offClassName =
        (typeof viewConfig.offDays === 'object' && viewConfig.offDays.className) || 'bg-muted/25'

    return (
        <div
            className={[
                'min-h-9 min-w-0 rounded-md bg-background p-1 shadow-grid-cell',
                isOff ? offClassName : '',
                isToday ? 'bg-primary/5' : '',
                isOutside ? 'opacity-60' : '',
                viewConfig.dayClassName?.(day) ?? '',
            ].join(' ')}
            data-slot="event-calendar-time-grid-all-day-cell">
            <div className="grid gap-1">
                {segments.allDay.map(segment => (
                    <EventCalendarEvent
                        className="min-h-7 items-center"
                        key={segment.occurrence.key}
                        segment={segment}
                    />
                ))}
            </div>
        </div>
    )
}

function EventCalendarTimeGutterSlot<TData>({
    day,
    slot,
}: {
    readonly day: Date
    readonly slot: EventCalendarTimeSlot
}) {
    const settings = useEventCalendarSettings<TData>()
    const viewConfig = useEventCalendarViewConfig<TData>()
    const slotStart = getSlotDate(day, slot.startMinute, settings.timeZone)
    const labelFormat =
        slot.startMinute % 60 === 0
            ? settings.i18n.formats.timeGutter
            : settings.i18n.formats.timeGutterMinute

    return (
        <div
            aria-hidden="true"
            className="sticky start-0 z-[25] flex h-[var(--ec-slot-min-height)] items-start justify-end bg-surface-inset pe-1.5 pt-1.5 text-[0.6875rem] tabular-nums text-muted-foreground"
            data-slot="event-calendar-time-gutter-slot">
            {viewConfig.renderTimeGutterSlot?.({
                hour: Math.floor(slot.startMinute / 60),
                minute: slot.startMinute % 60,
                time: slotStart,
            }) ??
                localizeDigits(
                    format(toZoned(slotStart, settings.timeZone), labelFormat, {
                        locale: settings.locale,
                    }),
                    settings.locale?.code ?? 'en'
                )}
        </div>
    )
}

function EventCalendarTimeGridSlot<TData>({
    boundsEndMin,
    boundsStartMin,
    day,
    slot,
    view,
}: {
    readonly boundsEndMin: number
    readonly boundsStartMin: number
    readonly day: Date
    readonly slot: EventCalendarTimeSlot
    readonly view: 'week' | 'day'
}) {
    const settings = useEventCalendarSettings<TData>()
    const viewConfig = useEventCalendarViewConfig<TData>()
    const { segments, isToday, isOutside } = useEventCalendarDay<TData>(day)
    const { effective } = useEventCalendarViewSettings()
    const dayStart = zonedStartOfDay(day, settings.timeZone)
    const slotStart = getSlotDate(day, slot.startMinute, settings.timeZone)
    const slotEnd = getSlotDate(day, slot.endMinute, settings.timeZone)
    const timeLabel = settings.i18n.functions.formatEventTime(slotStart, slotEnd, false, {
        locale: settings.locale,
    })
    const timedSegments = segments.timed.filter(segment => {
        const segmentStart = segment.startMin ?? slot.startMinute
        return segmentStart >= slot.startMinute && segmentStart < slot.endMinute
    })
    const isOff = resolveOffDay(
        day,
        settings.timeZone,
        effective.offDays
            ? typeof viewConfig.offDays === 'object'
                ? viewConfig.offDays
                : true
            : false,
        settings.weekendDays
    )
    const offClassName =
        (typeof viewConfig.offDays === 'object' && viewConfig.offDays.className) || 'bg-muted/25'
    const dayLabel =
        settings.calendarSystem === 'gregory'
            ? localizeDigits(
                  format(toZoned(dayStart, settings.timeZone), settings.i18n.formats.dayAria, {
                      locale: settings.locale,
                  }),
                  settings.locale?.code ?? 'en'
              )
            : formatCivilCalendarDate(
                  dayStart,
                  settings.timeZone,
                  settings.locale?.code ?? 'en',
                  settings.calendarSystem,
                  { day: 'numeric', month: 'long', weekday: 'long', year: 'numeric' }
              )
    const addLabel = `${settings.i18n.labels.addEvent}: ${dayLabel}, ${timeLabel}`
    const handleSlotClick = (event: MouseEvent<HTMLDivElement>) => {
        if (
            event.target instanceof Element &&
            (event.target.closest('[data-slot="event-calendar-event"]') ||
                event.target.closest('[data-slot="event-calendar-more"]'))
        )
            return
        if ((view === 'week' || view === 'day') && timedSegments.length > 0) return
        settings.onSlotClick?.(
            {
                date: slotStart,
                end: slotEnd,
                allDay: false,
                view,
            },
            event
        )
    }
    const handleAddClick = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation()
        settings.onSlotClick?.(
            {
                date: slotStart,
                end: slotEnd,
                allDay: false,
                view,
            },
            event
        )
    }

    const addButton = viewConfig.showDayAddButton ? (
        <EventCalendarTimeGridAddButton
            addLabel={addLabel}
            occupied={timedSegments.length > 0}
            onClick={handleAddClick}
        />
    ) : null
    // Up to two entries stack full-width inside the hour slot (2 * 1.5rem + 0.125rem gap + 0.25rem
    // padding = 3.375rem inside the 3.5rem cell). Three or more show the first entry plus an
    // anchored "+N more" popover so entries never overlap or spill into the next hour.
    const { visible: visibleSegments, overflowCount } = partitionTimeSlotSegments(timedSegments)
    const slotHeaderLabel = `${dayLabel}, ${timeLabel}`
    const publicationStack =
        timedSegments.length > 0 ? (
            <div className="relative z-20 flex h-full min-w-0 flex-col gap-0.5 overflow-hidden p-0.5">
                {visibleSegments.map(segment => (
                    <EventCalendarTimeGridEvent<TData>
                        key={segment.occurrence.key}
                        segment={segment}
                    />
                ))}
                {overflowCount > 0 ? (
                    <EventCalendarTimeSlotOverflow<TData>
                        count={overflowCount}
                        headerLabel={slotHeaderLabel}
                        segments={timedSegments}
                    />
                ) : null}
            </div>
        ) : null
    return (
        <div
            className={[
                'group/time-slot relative h-[var(--ec-slot-min-height)] min-w-0 cursor-pointer bg-background shadow-grid-cell transition-colors hover:bg-muted/50',
                isOff ? offClassName : '',
                isToday ? 'bg-primary/5' : '',
                isOutside ? 'opacity-60' : '',
                viewConfig.dayClassName?.(day) ?? '',
            ].join(' ')}
            data-day={format(toZoned(day, settings.timeZone), 'yyyy-MM-dd')}
            data-empty={timedSegments.length === 0 ? true : undefined}
            data-slot="event-calendar-time-slot"
            data-time={format(toZoned(slotStart, settings.timeZone), 'HH:mm')}
            onClick={handleSlotClick}>
            {/* The consumer's day-column background layer, clipped to this cell:
                overlays position from the cell's bounds in minutes. */}
            <div className="pointer-events-none absolute inset-0">
                {viewConfig.renderDayColumnBackground?.({
                    day,
                    boundsStartMin: slot.startMinute,
                    boundsEndMin: slot.endMinute,
                    totalMinutes: boundsEndMin - boundsStartMin,
                })}
            </div>
            {publicationStack}
            {addButton}
        </div>
    )
}

function EventCalendarTimeSlotOverflow<TData>({
    count,
    headerLabel,
    segments,
}: {
    readonly count: number
    readonly headerLabel: string
    readonly segments: readonly EventCalendarSegment<TData>[]
}) {
    const settings = useEventCalendarSettings<TData>()
    const viewConfig = useEventCalendarViewConfig<TData>()
    const [open, setOpen] = useState(false)
    const headerId = useId()
    const isDragging = useEventCalendarSelector<unknown, boolean>(state => state.drag !== null)

    useEffect(() => {
        if (isDragging) setOpen(false)
    }, [isDragging])

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                data-slot="event-calendar-more"
                className={cn(
                    'text-muted-foreground hover:text-foreground hover:bg-muted/70 flex h-6 w-full cursor-pointer items-center truncate rounded-sm px-1.5 text-start text-[0.6875rem] font-medium transition-colors',
                    viewConfig.classNames?.moreIndicator
                )}
                onClick={(event: MouseEvent) => {
                    event.stopPropagation()
                }}>
                {settings.i18n.labels.more(count)}
            </PopoverTrigger>
            <PopoverContent
                data-slot="event-calendar-more-popover"
                align={viewConfig.morePopoverAlign}
                aria-labelledby={headerId}
                className={cn('w-64 p-2 text-xs', viewConfig.classNames?.morePopover)}
                onClick={(event: MouseEvent) => event.stopPropagation()}>
                <div
                    id={headerId}
                    className={cn(
                        'text-muted-foreground px-1 py-1 text-xs font-medium',
                        viewConfig.classNames?.morePopoverHeader
                    )}>
                    {headerLabel}
                </div>
                {viewConfig.scrollbars === 'native' ? (
                    <div
                        data-ec-native-scroll=""
                        className="-me-2 max-h-(--ec-more-max-height,16rem) min-h-0 overflow-y-auto">
                        <div className="flex flex-col gap-1 py-1 ps-1 pe-4">
                            {segments.map(segment => (
                                <EventCalendarEvent
                                    key={segment.occurrence.key}
                                    segment={segment}
                                    className="py-0.5"
                                />
                            ))}
                        </div>
                    </div>
                ) : (
                    <ScrollArea className="-me-2 min-h-0 **:data-[slot=scroll-area-viewport]:max-h-(--ec-more-max-height,16rem)">
                        <div className="flex flex-col gap-1 py-1 ps-1 pe-4">
                            {segments.map(segment => (
                                <EventCalendarEvent
                                    key={segment.occurrence.key}
                                    segment={segment}
                                    className="py-0.5"
                                />
                            ))}
                        </div>
                    </ScrollArea>
                )}
            </PopoverContent>
        </Popover>
    )
}

function EventCalendarTimeGridAddButton({
    addLabel,
    occupied,
    onClick,
}: {
    readonly addLabel: string
    readonly occupied: boolean
    readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void
}) {
    return (
        <IconButton
            variant="ghost"
            size="icon-xs"
            label={addLabel}
            className="pointer-events-none absolute end-1 top-0.5 z-30 flex size-6 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground opacity-0 shadow-control transition-[background-color,box-shadow,opacity] group-hover/time-slot:pointer-events-auto group-hover/time-slot:opacity-100 group-focus-within/time-slot:pointer-events-auto group-focus-within/time-slot:opacity-100 hover:bg-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            data-slot="event-calendar-time-slot-add"
            onClick={onClick}
            tabIndex={occupied ? 0 : -1}
            type="button">
            <AddIcon aria-hidden="true" className="size-3.5" />
        </IconButton>
    )
}

function EventCalendarTimeGridEvent<TData>({
    segment,
}: {
    readonly segment: EventCalendarSegment<TData>
}) {
    return (
        <EventCalendarEvent
            className="pointer-events-auto !min-h-0 h-6 shrink-0 items-center overflow-hidden rounded-sm px-1.5 text-[0.6875rem] whitespace-nowrap"
            segment={segment}
        />
    )
}

function getSlotDate(day: Date, minute: number, timeZone: string) {
    return addMinutes(toZoned(zonedStartOfDay(day, timeZone), timeZone), minute)
}

function readColumnWidths(storageKey: string | undefined, columnCount: number): number[] | null {
    if (storageKey === undefined || typeof window === 'undefined') return null
    try {
        const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
        if (!Array.isArray(parsed) || parsed.length !== columnCount) return null
        const widths = parsed.map(value => (typeof value === 'number' ? value : Number.NaN))
        if (
            widths.some(
                width =>
                    !Number.isFinite(width) ||
                    width < DAY_COLUMN_MIN_WIDTH ||
                    width > DAY_COLUMN_MAX_WIDTH
            )
        )
            return null
        return widths
    } catch {
        return null
    }
}

function resizeColumn(widths: readonly number[], columnIndex: number, delta: number) {
    const current = widths[columnIndex] ?? DAY_COLUMN_MIN_WIDTH
    const nextWidth = Math.min(
        DAY_COLUMN_MAX_WIDTH,
        Math.max(DAY_COLUMN_MIN_WIDTH, current + delta)
    )
    const next = [...widths]
    next[columnIndex] = Math.round(nextWidth)
    return next
}

function formatTimeSlot(minutes: number) {
    const hour = Math.floor(minutes / 60)
    const minute = minutes % 60
    return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`
}

function findVerticalScroller(element: HTMLElement): HTMLElement | null {
    const containedScroller = element.querySelector<HTMLElement>(
        '[data-slot="event-calendar-time-grid-scroll"][data-scroll-mode="contained"]'
    )
    if (containedScroller !== null) return containedScroller

    for (
        let ancestor = element.parentElement;
        ancestor !== null;
        ancestor = ancestor.parentElement
    ) {
        const style = window.getComputedStyle(ancestor)
        if (!['auto', 'overlay', 'scroll'].includes(style.overflowY)) continue
        if (ancestor.scrollHeight > ancestor.clientHeight) return ancestor
    }

    const scrollingElement = document.scrollingElement
    return scrollingElement instanceof HTMLElement ? scrollingElement : null
}

export { EventCalendarTimeGrid, partitionTimeSlotSegments }
