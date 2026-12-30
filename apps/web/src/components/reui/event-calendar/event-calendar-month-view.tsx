// Title: Event Calendar Month View
// Description: ARIA-grid month view with week rows, day cells, event chips, and overflow counts.

'use client'

import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { ScrollArea } from '@postdot/ui/components/scroll-area'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { addDays, format, getWeek, type Locale } from 'date-fns'
import {
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type Ref,
} from 'react'

import {
    EventCalendarViewContext,
    useEventCalendar,
    useEventCalendarDay,
    useEventCalendarSelector,
    useEventCalendarSettings,
    useEventCalendarViewConfig,
    useEventCalendarViewSettings,
    useEventCalendarWeek,
} from '@/components/reui/event-calendar/event-calendar'
import {
    useEventCalendarGestures,
    wasRecentChipPress,
    wasRecentDrag,
} from '@/components/reui/event-calendar/event-calendar-dnd'
import {
    EVENT_CALENDAR_GHOST,
    EVENT_CALENDAR_SLOT_DRAFT,
    EventCalendarEvent,
} from '@/components/reui/event-calendar/event-calendar-event'
import {
    getDayKey,
    getRangeKey,
    resolveOffDay,
    toZoned,
    zonedStartOfDay,
} from '@/components/reui/event-calendar/event-calendar-lib'
import type {
    EventCalendarDateRange,
    EventCalendarDragState,
    EventCalendarEventId,
    EventCalendarSegment,
} from '@/components/reui/event-calendar/event-calendar-types'
import { formatCivilCalendarDate, localizeDigits } from '@/lib/format'

// Layout-effect on the client (measure before paint, no flash), plain effect on
// the server (never runs there) to avoid the SSR useLayoutEffect warning.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

/**
 * One column's weekday name. It is read from the same date the column's cells are
 * built from, in the project's zone, so the header can never name a weekday other
 * than the one under it — the agreement a Persian reader missed when the header
 * was printed in a form that looked like day numbers (QA2B-2).
 */
export function monthDayHeaderLabel(
    day: Date,
    {
        locale,
        localeCode,
        pattern,
        timeZone,
    }: {
        readonly locale: Locale | undefined
        /** The locale's own code, for the digits the label is written in. */
        readonly localeCode: string
        /** The date-fns weekday pattern the header prints. */
        readonly pattern: string
        readonly timeZone: string
    }
): string {
    return localizeDigits(format(toZoned(day, timeZone), pattern, { locale }), localeCode)
}

// An occurrence key encodes the start instant and is also the chip's React key,
// so committing a move re-keys the chip: React remounts it and the browser
// drops focus to <body>. The chip that owns focus is recorded here so the cell
// rendering its replacement can hand focus back. Module scope because the drop
// can land in a different cell than the one the chip left, and only one element
// holds focus at a time anyway.
let focusedChip: {
    node: HTMLElement
    eventId: EventCalendarEventId
    recurrenceIndex?: number
} | null = null

/** Give focus back to the recorded chip's replacement, if `root` renders it. */
function restoreChipFocus(root: HTMLElement | null, segments: EventCalendarSegment[]) {
    const pending = focusedChip
    // Only a chip removed WHILE focused needs help: a node still in the tree, or
    // a focus that has already moved on by itself, is left alone.
    if (!root || !pending || pending.node.isConnected) return
    const active = document.activeElement
    if (active && active !== document.body) return
    const index = segments.findIndex(
        segment =>
            segment.occurrence.eventId === pending.eventId &&
            segment.occurrence.recurrenceIndex === pending.recurrenceIndex
    )
    if (index < 0) return
    const chip = root.querySelectorAll<HTMLElement>('[data-slot=event-calendar-event]')[index]
    if (!chip) return
    // cleared first: focus() re-records through the new chip's own onFocus
    focusedChip = null
    chip.focus()
}

interface EventCalendarMonthViewProps extends useRender.ComponentProps<'div'> {
    maxEventsPerCell?: number | 'auto'
    /** Day whose cell should reveal its complete timed event list in place. */
    expandedDay?: Date | null
}

/**
 * One date label in the calendar's own system: date-fns patterns in the
 * Gregorian path, the same label from Intl in the locale's calendar
 * (Persian, Buddhist, …) so day numbers never contradict the month title.
 */
function formatMonthDate(
    day: Date,
    settings: ReturnType<typeof useEventCalendarSettings>,
    pattern: string,
    civilOptions: Intl.DateTimeFormatOptions
): string {
    const localeCode = settings.locale?.code ?? 'en'
    if (settings.calendarSystem !== 'gregory') {
        return formatCivilCalendarDate(
            day,
            settings.timeZone,
            localeCode,
            settings.calendarSystem,
            civilOptions
        )
    }
    return localizeDigits(
        format(toZoned(day, settings.timeZone), pattern, { locale: settings.locale }),
        localeCode
    )
}

function EventCalendarMonthView({
    className,
    render,
    maxEventsPerCell,
    expandedDay,
    ...props
}: EventCalendarMonthViewProps) {
    const instance = useEventCalendar()
    const settings = useEventCalendarSettings()
    const viewConfig = useEventCalendarViewConfig()
    const visibleRange = useEventCalendarSelector<unknown, EventCalendarDateRange>(
        state => state.visibleRange,
        {
            isEqual: (a, b) => getRangeKey(a) === getRangeKey(b),
        }
    )
    const anchorDate = useEventCalendarSelector(state => state.date)

    const { effective } = useEventCalendarViewSettings()
    const weeks = useMemo(() => {
        const days: Date[] = []
        let cursor = zonedStartOfDay(visibleRange.start, settings.timeZone)
        while (cursor < visibleRange.end) {
            days.push(cursor)
            cursor = zonedStartOfDay(
                addDays(toZoned(cursor, settings.timeZone), 1),
                settings.timeZone
            )
        }
        const rows: Date[][] = []
        for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7))
        if (effective.weekends) return rows
        return rows.map(row =>
            row.filter(
                day => !settings.weekendDays.includes(toZoned(day, settings.timeZone).getDay())
            )
        )
    }, [visibleRange, settings.timeZone, settings.weekendDays, effective.weekends])

    const headerDays = weeks[0] ?? []
    const title = settings.i18n.functions.formatTitle('month', {
        date: toZoned(anchorDate, settings.timeZone),
        activeRange: instance.api.getActiveRange(),
        visibleRange,
        locale: settings.locale,
    })

    const gridTemplateColumns = `${effective.weekNumbers ? 'var(--ec-week-number-w, 2.75rem) ' : ''}repeat(${headerDays.length}, minmax(0, 1fr))`
    const cap = maxEventsPerCell ?? viewConfig.maxEventsPerCell
    const contained = viewConfig.scrollMode !== 'page'
    const expandedDayKey =
        expandedDay === null || expandedDay === undefined
            ? null
            : getDayKey(expandedDay, settings.timeZone)

    // "auto" fits as many event rows as the cell height allows and rolls the rest
    // into "+N more". Only the contained mode gives a cell a bounded height to
    // measure; page mode grows to fit, so "auto" there keeps the fixed fallback.
    const autoFit = cap === 'auto' && contained
    // slotProbe resolves the event-row height (--ec-month-bar-h) to px, honoring
    // the current font size and any consumer override; contentProbe is the first
    // cell's flex-1 content area, whose height is the event space per cell.
    const slotProbeRef = useRef<HTMLDivElement | null>(null)
    const contentProbeRef = useRef<HTMLDivElement | null>(null)
    const countProbeRef = useRef<HTMLDivElement | null>(null)
    const [autoCap, setAutoCap] = useState<number | null>(null)
    // How many rows still fit once the "+N more" line has taken its own, shorter, line.
    const [autoCapWithCount, setAutoCapWithCount] = useState<number | null>(null)
    const measureCap = useCallback(() => {
        const content = contentProbeRef.current
        const slot = slotProbeRef.current
        if (!content || !slot) return
        const laneH = slot.getBoundingClientRect().height
        if (laneH <= 0) return
        const cs = getComputedStyle(content)
        const inner = content.clientHeight - (parseFloat(cs.paddingTop) || 0)
        const gap = parseFloat(cs.rowGap) || 0
        // N rows occupy N*laneH - gap (the last row has no trailing gap)
        setAutoCap(Math.max(1, Math.floor((inner + gap) / laneH)))
        const countH = countProbeRef.current?.getBoundingClientRect().height ?? 0
        setAutoCapWithCount(Math.max(0, Math.floor((inner - countH) / laneH)))
    }, [])
    useIsoLayoutEffect(() => {
        if (!autoFit) {
            setAutoCap(null)
            setAutoCapWithCount(null)
            return
        }
        const content = contentProbeRef.current
        if (!content || typeof ResizeObserver === 'undefined') return
        measureCap()
        const observer = new ResizeObserver(measureCap)
        observer.observe(content)
        return () => observer.disconnect()
        // re-observe the first cell after a re-layout (row count or month change)
    }, [autoFit, measureCap, weeks.length, anchorDate])
    const resolvedCap = cap === 'auto' ? (autoFit ? (autoCap ?? 3) : 3) : cap

    const defaultProps = {
        'data-slot': 'event-calendar-month-view',
        'data-view': 'month',
        role: 'grid',
        'aria-label': title,
        className: cn(
            'flex flex-col border-t',
            contained && 'min-h-0 flex-1 overflow-hidden',
            viewConfig.classNames?.monthView,
            className
        ),
        children: (
            <>
                <div
                    role="row"
                    data-slot="event-calendar-month-header"
                    // @container scopes the narrow-label breakpoint to the header row
                    className={cn('@container grid border-b', viewConfig.classNames?.monthHeader)}
                    style={{ gridTemplateColumns }}>
                    {effective.weekNumbers && (
                        <div
                            role="columnheader"
                            aria-hidden
                            className={cn(
                                'border-e px-2 py-1.5',
                                viewConfig.classNames?.weekNumber
                            )}
                        />
                    )}
                    {headerDays.map(day => (
                        <div
                            key={day.getTime()}
                            role="columnheader"
                            className={cn(
                                'text-muted-foreground truncate px-2 py-1.5 font-medium',
                                viewConfig.classNames?.monthDayHeader
                            )}>
                            {viewConfig.renderDayHeader?.({
                                day,
                                view: 'month',
                                isToday:
                                    getDayKey(day, settings.timeZone) ===
                                    getDayKey(new Date(), settings.timeZone),
                            }) ?? (
                                <>
                                    <span className="@max-[36rem]:hidden">
                                        {monthDayHeaderLabel(day, {
                                            locale: settings.locale,
                                            localeCode: settings.locale?.code ?? 'en',
                                            pattern: settings.i18n.formats.monthDayHeader,
                                            timeZone: settings.timeZone,
                                        })}
                                    </span>
                                    <span className="hidden @max-[36rem]:inline">
                                        {monthDayHeaderLabel(day, {
                                            locale: settings.locale,
                                            localeCode: settings.locale?.code ?? 'en',
                                            pattern: settings.i18n.formats.monthDayHeaderNarrow,
                                            timeZone: settings.timeZone,
                                        })}
                                    </span>
                                </>
                            )}
                        </div>
                    ))}
                </div>
                <div
                    data-slot="event-calendar-month-body"
                    className={cn(
                        'grid',
                        contained && 'min-h-0 flex-1',
                        viewConfig.classNames?.monthBody
                    )}
                    style={{
                        gridTemplateRows: contained
                            ? `repeat(${weeks.length}, minmax(0, 1fr))`
                            : `repeat(${weeks.length}, minmax(var(--ec-month-row-min-h, 8rem), auto))`,
                    }}>
                    {weeks.map((week, rowIndex) => (
                        <EventCalendarMonthWeek
                            key={rowIndex}
                            week={week}
                            gridTemplateColumns={gridTemplateColumns}
                            showWeekNumber={effective.weekNumbers}
                            cap={resolvedCap}
                            capWithCount={autoFit ? (autoCapWithCount ?? 2) : null}
                            contentRef={rowIndex === 0 ? contentProbeRef : undefined}
                            expandedDayKey={expandedDayKey}
                        />
                    ))}
                </div>
                {autoFit && (
                    <>
                        <div
                            ref={slotProbeRef}
                            aria-hidden
                            className="pointer-events-none invisible absolute h-[var(--ec-month-bar-h,1.75rem)] w-0"
                        />
                        <div
                            ref={countProbeRef}
                            aria-hidden
                            className={cn(
                                'pointer-events-none invisible absolute',
                                viewConfig.classNames?.moreIndicator
                            )}>
                            {settings.i18n.labels.moreCompact(1)}
                        </div>
                    </>
                )}
            </>
        ),
    }

    return (
        <EventCalendarViewContext.Provider value={{ view: 'month' }}>
            {useRender({
                defaultTagName: 'div',
                render,
                props: mergeProps<'div'>(defaultProps, props),
            })}
        </EventCalendarViewContext.Provider>
    )
}

/** Stands for the first day of a row without days. */
const noDay = new Date(0)

/**
 * One month week row. Multi-day / all-day events render as CONTINUOUS bars in
 * an overlay grid that spans day columns (colStart -> colSpan) and stacks by
 * lane; single-day timed events render inside each cell below the reserved bar
 * lanes. This is what makes a cross-day event read as one whole block instead
 * of a chip repeated per cell.
 */
function EventCalendarMonthWeek({
    week,
    gridTemplateColumns,
    showWeekNumber,
    cap,
    capWithCount,
    contentRef,
    expandedDayKey,
}: {
    week: Date[]
    gridTemplateColumns: string
    showWeekNumber: boolean
    cap: number
    /** Rows that fit beside the "+N more" line; null when the cap is not measured. */
    capWithCount: number | null
    /** Set on the first week only: forwarded to its first cell's content area so
     *  the view can measure the per-cell event height for "auto". */
    contentRef?: Ref<HTMLDivElement>
    expandedDayKey: string | null
}) {
    const settings = useEventCalendarSettings()
    const viewConfig = useEventCalendarViewConfig()
    // A row always has days; an empty one still calls the same hooks and draws nothing.
    const firstDay = week[0] ?? noDay
    const { bars, rowStart } = useEventCalendarWeek(firstDay)
    const colOffset = showWeekNumber ? 1 : 0
    const dayMs = 86400000
    const rowStartMs = zonedStartOfDay(rowStart ?? firstDay, settings.timeZone).getTime()
    // Day offsets from the TRUE row start (0-6) for each visible column, so a
    // weekends-hidden month still places bars on the right days.
    const offsets = week.map(d =>
        Math.round((zonedStartOfDay(d, settings.timeZone).getTime() - rowStartMs) / dayMs)
    )
    /** Clamp a day-offset span onto the visible columns; null = fully hidden. */
    const gridPos = (colStart: number, colSpan: number) => {
        let start = -1
        let end = -1
        for (let o = colStart; o < colStart + colSpan; o++) {
            const col = offsets.indexOf(o)
            if (col === -1) continue
            if (start === -1) start = col
            end = col
        }
        return start === -1 ? null : { col: start, span: end - start + 1 }
    }
    const covers = (b: EventCalendarSegment, dayOffset: number) =>
        (b.colStart ?? 0) <= dayOffset && dayOffset < (b.colStart ?? 0) + (b.colSpan ?? 1)
    const expandedDayOffset =
        expandedDayKey === null
            ? -1
            : week.findIndex(day => getDayKey(day, settings.timeZone) === expandedDayKey)
    const expandedBarKeys = new Set(
        expandedDayOffset < 0
            ? []
            : bars.filter(bar => covers(bar, expandedDayOffset)).map(bar => bar.occurrence.key)
    )
    const expandedRow = expandedDayOffset >= 0
    // Bars fit within the cap; deeper lanes fall into each day's "+N more" unless
    // they cross the expanded day. A continuous bar must be rendered across its
    // full span, so revealing one day can also reveal its neighboring segments.
    const visibleBars = bars.filter(
        b => (b.lane ?? 0) < cap || expandedBarKeys.has(b.occurrence.key)
    )
    // Occurrence keys of the bars hidden in each column (lane >= cap). Threaded to
    // the cell so its "+N more" popover can list the hidden bars WITHOUT re-listing
    // the visible ones (day buckets carry no lane, so the week row - which owns bar
    // laning - is the only place that knows which bars are hidden).
    const hiddenBarKeysByCol = week.map(
        (_, col) =>
            new Set(
                bars
                    .filter(
                        b =>
                            (b.lane ?? 0) >= cap &&
                            !expandedBarKeys.has(b.occurrence.key) &&
                            covers(b, offsets[col] ?? -1)
                    )
                    .map(b => b.occurrence.key)
            )
    )

    // Live move/resize ghost at the PROPOSED day span. Standardized treatment
    // (EVENT_CALENDAR_GHOST): move = the event carried as a full clone, resize =
    // the same clone with a dashed boundary; invalid adds destructive marking
    // while the engine shows the not-allowed cursor + validation hint.
    const dragGhost = useEventCalendarSelector<
        unknown,
        | (Pick<
              EventCalendarDragState,
              'kind' | 'valid' | 'occurrence' | 'proposedStart' | 'proposedEnd' | 'proposedAllDay'
          > & {
              colStart: number
              colSpan: number
              isStart: boolean
              isEnd: boolean
              color?: string
          })
        | null
    >(
        state => {
            const drag = state.drag
            if (!drag) return null
            const rowEndMs = rowStartMs + 7 * dayMs
            const startDayMs = zonedStartOfDay(drag.proposedStart, settings.timeZone).getTime()
            // exclusive end -> the last covered day
            const lastDayMs = zonedStartOfDay(
                new Date(drag.proposedEnd.getTime() - 1),
                settings.timeZone
            ).getTime()
            if (startDayMs >= rowEndMs || lastDayMs < rowStartMs) return null
            const startCol = Math.max(0, Math.round((startDayMs - rowStartMs) / dayMs))
            const endCol = Math.min(6, Math.round((lastDayMs - rowStartMs) / dayMs))
            if (endCol < startCol) return null
            return {
                kind: drag.kind,
                valid: drag.valid,
                occurrence: drag.occurrence,
                proposedStart: drag.proposedStart,
                proposedEnd: drag.proposedEnd,
                proposedAllDay: drag.proposedAllDay,
                colStart: startCol,
                colSpan: endCol - startCol + 1,
                isStart: startDayMs >= rowStartMs,
                isEnd: lastDayMs < rowEndMs,
                color: drag.occurrence.event.color,
            }
        },
        {
            isEqual: (a, b) =>
                a === b ||
                (a !== null &&
                    b !== null &&
                    a.colStart === b.colStart &&
                    a.colSpan === b.colSpan &&
                    a.valid === b.valid &&
                    a.kind === b.kind &&
                    a.proposedAllDay === b.proposedAllDay &&
                    a.proposedStart.getTime() === b.proposedStart.getTime() &&
                    a.proposedEnd.getTime() === b.proposedEnd.getTime()),
        }
    )
    if (week.length === 0) return null
    const ghostPos = dragGhost ? gridPos(dragGhost.colStart, dragGhost.colSpan) : null
    const ghostLane = dragGhost
        ? (bars.find(b => b.occurrence.key === dragGhost.occurrence.key)?.lane ?? 0)
        : 0
    // A single-day timed MOVE is indicated INLINE in the target cell (a
    // placeholder at the time-sorted position, rendered by EventCalendarMonthCell)
    // rather than as a bar in this overlay, so only bar drags and every resize
    // render the overlay ghost. Bars = all-day or multi-day (span > 1 day).
    const ghostIsBar =
        !!dragGhost &&
        (dragGhost.kind !== 'move' ||
            dragGhost.proposedAllDay ||
            dragGhost.proposedEnd.getTime() - dragGhost.proposedStart.getTime() > dayMs)

    return (
        <div
            role="row"
            data-slot="event-calendar-month-row"
            className={cn(
                'relative grid min-h-0 border-b last:border-b-0',
                expandedRow && 'min-h-max',
                viewConfig.classNames?.monthRow
            )}
            style={{ gridTemplateColumns }}>
            {showWeekNumber && (
                <div
                    role="rowheader"
                    data-slot="event-calendar-week-number"
                    className={cn(
                        'text-muted-foreground border-e px-2 pt-1 tabular-nums',
                        viewConfig.classNames?.weekNumber
                    )}>
                    {settings.i18n.labels.week(
                        getWeek(toZoned(firstDay, settings.timeZone), {
                            // locale supplies firstWeekContainsDate, so a de/ISO calendar
                            // numbers the year-boundary weeks its own way instead of falling
                            // back to US numbering; weekStartsOn stays explicit so the number
                            // keeps matching the rendered grid
                            locale: settings.locale,
                            weekStartsOn: settings.weekStartsOn,
                        })
                    )}
                </div>
            )}
            {week.map((day, col) => (
                <EventCalendarMonthCell
                    key={day.getTime()}
                    day={day}
                    cap={cap}
                    // Reserve lane space only for bars that pass through THIS cell, so a
                    // short multi-day event does not push down timed events in unrelated
                    // cells of the same row. Reserve down to the deepest covering bar
                    // lane so timed events always sit below every bar in their own cell.
                    reservedLanes={visibleBars.reduce(
                        (max, b) =>
                            covers(b, offsets[col] ?? -1) ? Math.max(max, (b.lane ?? 0) + 1) : max,
                        0
                    )}
                    hiddenBarKeys={hiddenBarKeysByCol[col] ?? new Set<string>()}
                    isLast={col === week.length - 1}
                    capWithCount={capWithCount}
                    contentRef={col === 0 ? contentRef : undefined}
                    expanded={
                        expandedDayKey !== null &&
                        getDayKey(day, settings.timeZone) === expandedDayKey
                    }
                />
            ))}
            {/* Continuous bar overlay: one element per bar, placed by grid-column so
          a cross-day span is a single unbroken block. pointer-events pass
          through the gaps to the cells below. NOT aria-hidden - these are the
          real interactive bars. */}
            {(visibleBars.length > 0 || (dragGhost && ghostPos && ghostIsBar)) && (
                <div
                    data-slot="event-calendar-month-bar-overlay"
                    className={cn(
                        'pointer-events-none absolute inset-x-0 top-0 z-10 grid pt-1.5',
                        viewConfig.classNames?.monthBarOverlay
                    )}
                    style={{
                        gridTemplateColumns,
                        gridAutoRows: 'var(--ec-month-bar-h, 1.75rem)',
                    }}>
                    {visibleBars.map(bar => {
                        const pos = gridPos(bar.colStart ?? 0, bar.colSpan ?? 1)
                        if (!pos) return null
                        return (
                            <div
                                key={bar.occurrence.key}
                                className={cn(
                                    'pointer-events-auto min-w-0 px-1',
                                    viewConfig.classNames?.monthBar
                                )}
                                style={{
                                    gridColumn: `${colOffset + pos.col + 1} / span ${pos.span}`,
                                    gridRow: (bar.lane ?? 0) + 1,
                                }}>
                                {/* lane height minus the 2px inter-lane gap */}
                                <EventCalendarEvent
                                    segment={bar}
                                    className="h-[calc(var(--ec-month-bar-h,1.75rem)-0.125rem)]"
                                />
                            </div>
                        )
                    })}
                    {dragGhost && ghostPos && ghostIsBar && (
                        <div
                            aria-hidden
                            className={cn('min-w-0 px-1', viewConfig.classNames?.monthBar)}
                            style={{
                                gridColumn: `${colOffset + ghostPos.col + 1} / span ${ghostPos.span}`,
                                gridRow: ghostLane + 1,
                            }}>
                            <div
                                data-slot="event-calendar-drag-ghost"
                                data-kind={dragGhost.kind}
                                data-drop-invalid={!dragGhost.valid || undefined}
                                className={cn(
                                    'h-[calc(var(--ec-month-bar-h,1.75rem)-0.125rem)]',
                                    dragGhost.kind === 'move'
                                        ? // faint drop placeholder only: the cursor-attached
                                          // carry clone owns the visual during moves
                                          cn(
                                              EVENT_CALENDAR_GHOST.move,
                                              !dragGhost.valid && EVENT_CALENDAR_GHOST.invalid
                                          )
                                        : cn(
                                              EVENT_CALENDAR_GHOST.resize,
                                              !dragGhost.valid && EVENT_CALENDAR_GHOST.invalidResize
                                          ),
                                    viewConfig.classNames?.dragGhost
                                )}
                                style={
                                    {
                                        '--ec-event-color':
                                            dragGhost.color ?? 'var(--color-primary)',
                                    } as CSSProperties
                                }>
                                {dragGhost.kind !== 'move' && (
                                    <EventCalendarEvent
                                        preview
                                        segment={{
                                            occurrence: {
                                                ...dragGhost.occurrence,
                                                start: dragGhost.proposedStart,
                                                end: dragGhost.proposedEnd,
                                            },
                                            day: week[ghostPos.col] ?? firstDay,
                                            isStart: dragGhost.isStart,
                                            isEnd: dragGhost.isEnd,
                                            continuesBefore: !dragGhost.isStart,
                                            continuesAfter: !dragGhost.isEnd,
                                        }}
                                        className={cn(
                                            'h-full inset-ring-0',
                                            !dragGhost.valid && EVENT_CALENDAR_GHOST.invalidContent
                                        )}
                                    />
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

function EventCalendarMonthCell({
    day,
    cap,
    reservedLanes,
    hiddenBarKeys,
    isLast,
    capWithCount,
    contentRef,
    expanded,
}: {
    day: Date
    cap: number
    reservedLanes: number
    /** Occurrence keys of the bars hidden in THIS column (lane >= cap), from the
     *  week row. Lets the cell list hidden bars in its overflow popover without
     *  re-listing the bars already visible in the row overlay. */
    hiddenBarKeys: Set<string>
    /** Last column in the row - drops the right border so the grid's outer edge
     *  is owned by the container, not a doubled cell border. Passed explicitly
     *  because the bar overlay renders after the cells, so `:last-child` is
     *  unreliable on rows that have bars. */
    isLast: boolean
    /** Rows that fit beside the "+N more" line, so the visible chips and the count
     *  always fit the measured cell height; null when the cap is not measured. */
    capWithCount: number | null
    /** Set on the first cell only: measured to derive the "auto" cap. */
    contentRef?: Ref<HTMLDivElement>
    /** When true, reveal every timed event and let the week row grow naturally. */
    expanded: boolean
}) {
    const settings = useEventCalendarSettings()
    const viewConfig = useEventCalendarViewConfig()
    const gestures = useEventCalendarGestures()
    const { segments, isToday, isOutside } = useEventCalendarDay(day)

    const dayStart = zonedStartOfDay(day, settings.timeZone)
    const dayEnd = addDays(toZoned(dayStart, settings.timeZone), 1)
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

    const isDropTarget = useEventCalendarSelector<unknown, 'valid' | 'invalid' | null>(state => {
        const drag = state.drag
        if (!drag) return null
        const covered = drag.proposedStart < dayEnd && drag.proposedEnd > dayStart
        if (!covered) return null
        return drag.valid ? 'valid' : 'invalid'
    })
    // Hide hover affordances mid-gesture: the only intent is the drop target.
    // Gated on the one thing that reads it: a plain global boolean flips for all
    // 42 cells the moment a gesture starts and again when it ends, which is pure
    // waste in the default configuration where no add button renders.
    const isInteracting = useEventCalendarSelector<unknown, boolean>(state =>
        viewConfig.showDayAddButton ? state.drag !== null || state.slotDraft !== null : false
    )
    const inDraft = useEventCalendarSelector<unknown, { isStart: boolean; isEnd: boolean } | null>(
        state => {
            const draft = state.slotDraft
            if (!draft || !draft.allDay) return null
            if (draft.start >= dayEnd || draft.end <= dayStart) return null
            return {
                isStart: draft.start >= dayStart,
                isEnd: draft.end <= dayEnd,
            }
        },
        {
            isEqual: (a, b) =>
                a === b ||
                (a !== null && b !== null && a.isStart === b.isStart && a.isEnd === b.isEnd),
        }
    )

    // Month drag-create selects whole DAYS, so the readout is a date range rather
    // than a time range. Held separately from `inDraft` above, which only knows
    // whether this cell is an edge of the selection, not what the selection is.
    const draftRange = useEventCalendarSelector<unknown, { start: Date; end: Date } | null>(
        state => {
            const draft = state.slotDraft
            if (!draft || !draft.allDay) return null
            return { start: draft.start, end: draft.end }
        },
        {
            isEqual: (a, b) =>
                a === b ||
                (a !== null &&
                    b !== null &&
                    a.start.getTime() === b.start.getTime() &&
                    a.end.getTime() === b.end.getTime()),
        }
    )
    // A single-day timed MOVE landing on THIS day: expose the proposed
    // minute-of-day (+ color/validity) so the cell can render a drop placeholder
    // at the correct time-sorted position, instead of the overlay marking a bar
    // over the first chip. Skipped for bars (they keep the overlay ghost) and for
    // a no-op move back onto the event's own day (the dimmed source already marks
    // the spot).
    const inlineDrop = useEventCalendarSelector<
        unknown,
        { min: number; valid: boolean; color?: string } | null
    >(
        state => {
            const drag = state.drag
            if (!drag || drag.kind !== 'move' || drag.proposedAllDay) return null
            if (drag.proposedEnd.getTime() - drag.proposedStart.getTime() > 86400000) return null
            const dropDayMs = zonedStartOfDay(drag.proposedStart, settings.timeZone).getTime()
            if (dropDayMs !== dayStart.getTime()) return null
            if (
                zonedStartOfDay(drag.occurrence.start, settings.timeZone).getTime() ===
                dayStart.getTime()
            )
                return null
            return {
                min: (drag.proposedStart.getTime() - dropDayMs) / 60000,
                valid: drag.valid,
                color: drag.occurrence.event.color,
            }
        },
        {
            isEqual: (a, b) =>
                a === b ||
                (a !== null &&
                    b !== null &&
                    a.min === b.min &&
                    a.valid === b.valid &&
                    a.color === b.color),
        }
    )

    // Bars (allDay/multi-day) are drawn by the week-row overlay; the cell renders
    // only single-day timed events, below the reserved bar lanes.
    const extraHidden = hiddenBarKeys.size
    const hiddenBarSegs = segments.allDay.filter(s => hiddenBarKeys.has(s.occurrence.key))
    const m = segments.timed.length
    const timedSlots = expanded ? Number.MAX_SAFE_INTEGER : Math.max(0, cap - reservedLanes)

    // Static (at-rest) split: what the cell shows with no drag. A measured cell keeps
    // room for the "+N more" line, so the count is never cut off by the cell's edge.
    const staticOverflow = !expanded && (extraHidden > 0 || m > timedSlots)
    const slotsWithCount =
        capWithCount === null ? timedSlots : Math.max(0, capWithCount - reservedLanes)
    const staticShown = expanded ? m : staticOverflow ? slotsWithCount : timedSlots
    // The "+N more" popover lists the whole day, the chips already visible in the
    // cell included, so the reader never pieces the day together out of the two
    // (Postdot DESIGN.md calendar contract, C4).
    const overflowSegments = expanded ? [] : [...hiddenBarSegs, ...segments.timed]

    // Live split: while a timed chip is dragged onto this day, render the day
    // exactly as it will look AFTER the drop. The dragged chip is a phantom in the
    // time-sorted order and is shown as the placeholder - inline where it lands,
    // or ON the "+N more" indicator when it lands in the overflow bucket (so the
    // user sees the drop will push it into "more"). The "+N more" count always
    // reflects the post-drop hidden total.
    let visibleTimed: EventCalendarSegment[]
    let overflowCount: number
    let placeholderIndex: number
    let placeholderAtMore: boolean
    if (!inlineDrop) {
        visibleTimed = segments.timed.slice(0, staticShown)
        overflowCount = expanded ? 0 : hiddenBarSegs.length + segments.timed.length - staticShown
        placeholderIndex = -1
        placeholderAtMore = false
    } else {
        // rank of the dragged chip in the resulting time-sorted list (chips are
        // time-ordered, so this is the count starting at or before its time)
        const insertRank = segments.timed.filter(s => (s.startMin ?? 0) <= inlineDrop.min).length
        const dropOverflow = !expanded && (extraHidden > 0 || m + 1 > timedSlots)
        // rows for timed items INCLUDING the phantom, before the "+N more" row
        const vis = dropOverflow ? slotsWithCount : m + 1
        placeholderAtMore = insertRank >= vis
        visibleTimed = placeholderAtMore
            ? segments.timed.slice(0, vis)
            : segments.timed.slice(0, Math.max(0, vis - 1))
        placeholderIndex = placeholderAtMore ? -1 : insertRank
        overflowCount = extraHidden + (m - visibleTimed.length) + (placeholderAtMore ? 1 : 0)
    }

    // No dep array: the replacement for a chip that lost focus to a commit can
    // appear on any re-render of any cell, and a cell with nothing to restore
    // bails after two comparisons.
    const rootRef = useRef<HTMLDivElement | null>(null)
    useIsoLayoutEffect(() => {
        restoreChipFocus(rootRef.current, visibleTimed)
    })

    // Faint dashed drop placeholder, tinted to the dragged event's color, echoing
    // the move ghost (EVENT_CALENDAR_GHOST.move); one chip-height tall so chips
    // shift by exactly one row when it is inserted.
    const dropPlaceholder = inlineDrop ? (
        <div
            key="ec-drop-placeholder"
            aria-hidden
            data-slot="event-calendar-drop-placeholder"
            data-drop-invalid={!inlineDrop.valid || undefined}
            className={cn(
                'shrink-0 rounded-sm border border-dashed',
                inlineDrop.valid
                    ? 'border-(--ec-event-color)/50 bg-(--ec-event-color)/8'
                    : 'border-destructive/70 bg-destructive/10',
                viewConfig.classNames?.dragGhost
            )}
            style={
                {
                    '--ec-event-color': inlineDrop.color ?? 'var(--color-primary)',
                    height: 'calc(var(--ec-month-bar-h, 1.75rem) - 0.125rem)',
                } as CSSProperties
            }
        />
    ) : null

    const defaultContent = (
        <>
            {/* Keep the date in a stable top row. Consumers can still reposition or
        replace this area through monthCellFooter/renderMonthCell, but the default
        composition reads like a scheduling surface rather than a number floating
        at the bottom of an empty cell. */}
            <div
                className={cn(
                    'flex shrink-0 items-center justify-between gap-1 px-2 pt-1.5',
                    viewConfig.classNames?.monthCellFooter
                )}>
                <span
                    data-slot="event-calendar-month-day-number"
                    aria-hidden="true"
                    className={cn(
                        'flex size-5 items-center justify-center rounded-full',
                        isOutside && 'text-muted-foreground',
                        // the filled circle already marks today; keep the number the same
                        // weight/size as the other days so it does not read as larger
                        // the lighter weight keeps the filled today state balanced with
                        // the surrounding day numbers.
                        isToday && 'bg-primary text-primary-foreground font-light',
                        viewConfig.classNames?.monthDayNumber
                    )}>
                    {formatMonthDate(day, settings, settings.i18n.formats.monthCellDay, {
                        day: 'numeric',
                    })}
                </span>
                <span className="sr-only">
                    {formatMonthDate(day, settings, settings.i18n.formats.monthCellAriaLabel, {
                        day: 'numeric',
                        month: 'long',
                        weekday: 'long',
                        year: 'numeric',
                    })}
                </span>
                {viewConfig.showDayAddButton && !isInteracting && (
                    <IconButton
                        variant="ghost"
                        size="icon-xs"
                        type="button"
                        data-slot="event-calendar-day-add"
                        label={`${settings.i18n.labels.addEvent}: ${formatMonthDate(
                            day,
                            settings,
                            settings.i18n.formats.monthCellAriaLabel,
                            {
                                day: 'numeric',
                                month: 'long',
                                weekday: 'long',
                                year: 'numeric',
                            }
                        )}`}
                        // a different icon/markup is a renderMonthCell job
                        className={cn(
                            'bg-primary text-primary-foreground flex size-5 cursor-pointer items-center justify-center rounded-sm opacity-0 transition-opacity group-hover/ec-cell:opacity-100 focus-visible:opacity-100',
                            viewConfig.classNames?.dayAddButton
                        )}
                        onClick={e => {
                            e.stopPropagation()
                            settings.onSlotClick?.({ date: day, allDay: true, view: 'month' }, e)
                        }}>
                        <AddIcon className="size-3.5" aria-hidden="true" />
                    </IconButton>
                )}
            </div>
            <div
                ref={contentRef}
                className={cn(
                    // gap-0.5 pairs with the 0.125rem subtraction in the lane spacer
                    // below; changing the gap requires renderMonthCell
                    // px-1 matches the all-day bar wrapper inset so single-day chips and
                    // multi-day bars line up on the same left/right edge in a cell
                    'flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden px-1 pt-1.5',
                    viewConfig.classNames?.monthCellContent,
                    expanded && 'min-h-max overflow-visible'
                )}>
                {reservedLanes > 0 && (
                    <div
                        aria-hidden
                        className="shrink-0"
                        style={{
                            // lane height already carries the 2px inter-lane gap; subtract
                            // it so spacer + the column's own gap-0.5 = the SAME 2px rhythm
                            // between the last bar and the first timed chip
                            height: `calc(${reservedLanes} * var(--ec-month-bar-h, 1.75rem) - 0.125rem)`,
                        }}
                    />
                )}
                {visibleTimed.flatMap((segment, i) => {
                    const chip = (
                        <EventCalendarEvent
                            key={segment.occurrence.key}
                            segment={segment}
                            // Remember the chip holding focus so a commit that re-keys it can
                            // hand focus back to the remounted one (see restoreChipFocus)
                            onFocus={e => {
                                focusedChip = {
                                    node: e.currentTarget,
                                    eventId: segment.occurrence.eventId,
                                    recurrenceIndex: segment.occurrence.recurrenceIndex,
                                }
                            }}
                            // A chip still in the tree lost focus on its own, so there is
                            // nothing to restore; only a blur from the remount is kept.
                            onBlur={e => {
                                if (e.currentTarget.isConnected) focusedChip = null
                            }}
                            // Hold a fixed height like the all-day lane above; without this
                            // the chip flex-shrinks to whatever room the cell has left, so
                            // cells with a reserved bar lane or a second chip render shorter
                            // chips.
                            className="shrink-0"
                        />
                    )
                    return i === placeholderIndex ? [dropPlaceholder, chip] : [chip]
                })}
                {placeholderIndex >= 0 &&
                    placeholderIndex >= visibleTimed.length &&
                    dropPlaceholder}
                {overflowCount > 0 && (
                    <EventCalendarMoreIndicator
                        day={day}
                        count={overflowCount}
                        segments={overflowSegments}
                        dropInto={
                            placeholderAtMore && inlineDrop
                                ? { color: inlineDrop.color, valid: inlineDrop.valid }
                                : undefined
                        }
                    />
                )}
            </div>
        </>
    )

    const content =
        viewConfig.renderMonthCell?.({
            day,
            segments,
            isToday,
            isOutside,
            overflowCount,
            defaultContent,
        }) ?? defaultContent

    return (
        <div
            ref={rootRef}
            role="gridcell"
            data-slot="event-calendar-month-cell"
            data-today={isToday || undefined}
            data-outside={isOutside || undefined}
            data-weekend={
                settings.weekendDays.includes(toZoned(day, settings.timeZone).getDay()) || undefined
            }
            data-ec-day={dayStart.getTime()}
            data-drop-target={isDropTarget ?? undefined}
            data-off={isOff || undefined}
            data-draft={inDraft ? '' : undefined}
            data-expanded={expanded || undefined}
            className={cn(
                'group/ec-cell relative flex min-h-0 min-w-0 flex-col overflow-hidden',
                !isLast && 'border-e',
                isOutside && !settings.showOutsideDays && 'invisible',
                isOff && offClassName,
                isToday &&
                    cn(
                        'bg-primary/3 border-b-primary/40 relative border-b-2',
                        viewConfig.todayClassName
                    ),
                // No drop-target bg fill on move/resize - the dragged bar + not-allowed
                // cursor carry the feedback; a cell-wide color wash is too distracting.
                // data-drop-target stays as an opt-in styling hook.
                inDraft && EVENT_CALENDAR_SLOT_DRAFT.surface,
                viewConfig.classNames?.monthCell,
                // A day-specific class is the most precise styling hook and must be
                // allowed to override the shared month-cell surface (e.g. an expanded
                // day highlight over bg-background).
                viewConfig.dayClassName?.(day),
                expanded && 'min-h-max overflow-visible'
            )}
            onPointerDown={e => {
                const target = e.target as HTMLElement
                if (target.closest('[data-slot=event-calendar-event]')) return
                if (target.closest('[data-slot=event-calendar-more]')) return
                gestures.beginCreate(e, day, true)
            }}
            onClick={e => {
                if (wasRecentDrag() || wasRecentChipPress()) return
                settings.onSlotClick?.({ date: day, allDay: true, view: 'month' }, e)
            }}>
            {inDraft && (
                <span
                    aria-hidden
                    data-slot="event-calendar-slot-draft"
                    className={cn(
                        'pointer-events-none absolute inset-0 z-10',
                        EVENT_CALENDAR_SLOT_DRAFT.segment,
                        inDraft.isStart && EVENT_CALENDAR_SLOT_DRAFT.segmentStart,
                        inDraft.isEnd && EVENT_CALENDAR_SLOT_DRAFT.segmentEnd,
                        viewConfig.classNames?.slotDraft
                    )}>
                    {/* Date-range readout, the month-view counterpart of the time-grid
              one. Rendered only on the FIRST cell of the selection, otherwise
              a three-day drag would repeat the same label three times. Pinned
              to the bottom because the day number owns the top of the cell,
              and given its own surface so it stays legible over event chips. */}
                    {inDraft.isStart && draftRange && (
                        <span
                            className={cn(
                                'absolute inset-x-1 bottom-1',
                                EVENT_CALENDAR_SLOT_DRAFT.label
                            )}>
                            {settings.i18n.functions.formatDayRange(
                                {
                                    start: toZoned(draftRange.start, settings.timeZone),
                                    end: toZoned(draftRange.end, settings.timeZone),
                                },
                                { locale: settings.locale }
                            )}
                        </span>
                    )}
                </span>
            )}
            {content}
        </div>
    )
}

interface EventCalendarMoreIndicatorProps {
    day: Date
    count: number
    /** The day's segments - bars first, then timed. The popover lists all of them,
     *  including the chips already visible in the cell, so the day reads whole. */
    segments: EventCalendarSegment[]
    /** Set while a timed chip is dragged and will land in THIS overflow bucket:
     *  the indicator itself becomes the drop placeholder (dashed, event-tinted) so
     *  it reads as "the chip joins the +N more list". */
    dropInto?: { color?: string; valid: boolean }
}

/**
 * "+N more" trigger opening a popover with the day's full event list.
 * onMoreClick returning false suppresses the built-in popover.
 */
function EventCalendarMoreIndicator({
    day,
    count,
    segments,
    dropInto,
}: EventCalendarMoreIndicatorProps) {
    const settings = useEventCalendarSettings()
    const viewConfig = useEventCalendarViewConfig()
    const [open, setOpen] = useState(false)
    const suppressNextOpenRef = useRef(false)
    const headerId = useId()

    // Grabbing a chip from this list starts a drag; close the popover so it does
    // not sit over the drop target while the event is carried to another day.
    const isDragging = useEventCalendarSelector<unknown, boolean>(state => state.drag !== null)
    useEffect(() => {
        if (isDragging) setOpen(false)
    }, [isDragging])

    return (
        <Popover
            open={open}
            onOpenChange={nextOpen => {
                if (nextOpen && suppressNextOpenRef.current) {
                    suppressNextOpenRef.current = false
                    return
                }
                setOpen(nextOpen)
            }}>
            <PopoverTrigger
                data-slot="event-calendar-more"
                data-drop-into={dropInto ? '' : undefined}
                data-drop-invalid={dropInto && !dropInto.valid ? '' : undefined}
                className={cn(
                    'text-muted-foreground hover:text-foreground shrink-0 cursor-pointer truncate rounded-sm px-1.5 text-start',
                    // While a dragged chip will land in this overflow bucket, the "+N more"
                    // link itself becomes the drop placeholder: dashed, event-tinted, one
                    // chip tall, so the drop target is unmistakable.
                    dropInto &&
                        cn(
                            'flex shrink-0 items-center border border-dashed',
                            dropInto.valid
                                ? 'text-foreground border-(--ec-event-color)/50 bg-(--ec-event-color)/8'
                                : 'border-destructive/70 bg-destructive/10 text-destructive-foreground'
                        ),
                    viewConfig.classNames?.moreIndicator
                )}
                style={
                    dropInto
                        ? ({
                              '--ec-event-color': dropInto.color ?? 'var(--color-primary)',
                              height: 'calc(var(--ec-month-bar-h, 1.75rem) - 0.125rem)',
                          } as CSSProperties)
                        : undefined
                }
                onClick={(e: React.MouseEvent) => {
                    e.stopPropagation()
                    const verdict = settings.onMoreClick?.(
                        day,
                        segments.map(segment => segment.occurrence),
                        e
                    )
                    if (verdict === false) {
                        // Base UI's trigger handler may request an open after this
                        // consumer callback. Keep the public `false` contract
                        // authoritative for that same activation.
                        suppressNextOpenRef.current = true
                        queueMicrotask(() => {
                            suppressNextOpenRef.current = false
                        })
                        e.preventDefault()
                        setOpen(false)
                    }
                }}>
                {viewConfig.renderMoreIndicator?.({ day, count, segments }) ?? (
                    <>
                        {/* A phone's column cuts the word off: the number alone says it there. */}
                        <span aria-hidden="true" className="sm:hidden">
                            {settings.i18n.labels.moreCompact(count)}
                        </span>
                        <span className="max-sm:sr-only">{settings.i18n.labels.more(count)}</span>
                    </>
                )}
            </PopoverTrigger>
            <PopoverContent
                data-slot="event-calendar-more-popover"
                align={viewConfig.morePopoverAlign}
                // The popover is a dialog, so it needs a name. The built-in body already
                // renders the day header this list belongs to, so point at that; a
                // consumer body has no header to point at and gets the same formatted
                // day as a label instead.
                aria-labelledby={viewConfig.renderMoreContent ? undefined : headerId}
                aria-label={
                    viewConfig.renderMoreContent
                        ? formatMonthDate(day, settings, settings.i18n.formats.moreDayHeader, {
                              day: 'numeric',
                              month: 'long',
                              weekday: 'long',
                          })
                        : undefined
                }
                // text-xs re-establishes the calendar's base type here because this
                // content is portaled out of the root subtree and cannot inherit it.
                className={cn('w-64 p-2 text-xs', viewConfig.classNames?.morePopover)}
                onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                {viewConfig.renderMoreContent ? (
                    viewConfig.renderMoreContent({
                        day,
                        segments,
                        close: () => setOpen(false),
                    })
                ) : (
                    <EventCalendarMoreDefaultContent
                        day={day}
                        segments={segments}
                        headerId={headerId}
                    />
                )}
            </PopoverContent>
        </Popover>
    )
}

/** Built-in "+N more" popover body: day header + the day's chips. */
function EventCalendarMoreDefaultContent({
    day,
    segments,
    headerId,
}: {
    day: Date
    segments: EventCalendarSegment[]
    /** Names the popover dialog: the header IS the list's accessible name. */
    headerId?: string
}) {
    const settings = useEventCalendarSettings()
    const viewConfig = useEventCalendarViewConfig()
    return (
        <>
            <div
                id={headerId}
                className={cn(
                    'text-muted-foreground px-1 py-1 text-xs font-medium',
                    viewConfig.classNames?.morePopoverHeader
                )}>
                {formatMonthDate(day, settings, settings.i18n.formats.moreDayHeader, {
                    day: 'numeric',
                    month: 'long',
                    weekday: 'long',
                })}
            </div>
            {/* The scroll region breaks out of the popover's right padding (-me-2)
            so the scrollbar sits flush in the gutter; the list then pads itself
            back (ps-1 aligns with the header, pe-4 clears the ~10px bar with a
            gap) and adds py-1 so the first/last focus ring is not clipped by
            the overflow. Layout is identical with or without a scrollbar. */}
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
        </>
    )
}

export { EventCalendarMonthView, EventCalendarMoreIndicator }
export type { EventCalendarMonthViewProps, EventCalendarMoreIndicatorProps }
