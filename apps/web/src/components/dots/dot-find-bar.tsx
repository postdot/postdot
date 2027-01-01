import { TZDate } from '@date-fns/tz'
import { Calendar, calendarLocales } from '@postdot/ui/components/calendar'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { AltArrowUpIcon } from '@solar-icons/react/linear/alt-arrow-up'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'

import { pickerCalendarLabel, pickerWeekdayLabel } from '@/components/date-time-picker'
import { getBrowserTimeZone } from '@/lib/date-time'
import { findLines, foundLinesMax, useDotsClient } from '@/lib/dots'
import { formatNumber } from '@/lib/format'
import { localeDir } from '@/lib/locale-direction'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

/** What is looked for, and the line that is shown now. */
export interface DotFind {
    readonly words: string
    readonly line: number | undefined
}

/**
 * Finds words anywhere in the conversation, or goes to a day. The newest result comes first, and
 * Enter goes back in time: that is where what they look for lies.
 */
export function DotFindBar({
    dotId,
    since,
    field,
    readingAt,
    onFind,
    onGo,
    onDay,
    onClose,
}: {
    readonly dotId: string
    /** When the conversation began. */
    readonly since: number
    readonly field: RefObject<HTMLInputElement | null>
    /** When what is on the screen was said. */
    readonly readingAt: () => number
    readonly onFind: (find: DotFind) => void
    readonly onGo: (line: number) => Promise<unknown>
    /** The first moment of the day they chose. */
    readonly onDay: (at: number) => void
    readonly onClose: () => void
}) {
    const locale = getLocale()
    const client = useDotsClient()
    const [typed, setTyped] = useState('')
    const [words, setWords] = useState('')
    useEffect(() => {
        const timer = setTimeout(() => setWords(typed.trim()), 200)
        return () => clearTimeout(timer)
    }, [typed])
    const found = useQuery(
        {
            queryKey: ['dot-find', dotId, words],
            queryFn: ({ signal }) => findLines(dotId, words, signal),
            enabled: words !== '',
            placeholderData: keepPreviousData,
            staleTime: 0,
            gcTime: 0,
            refetchOnWindowFocus: false,
            retry: 1,
        },
        client
    )
    const settled = words !== '' && words === typed.trim() && !found.isPlaceholderData
    const lines = settled ? (found.data?.lines ?? []) : []
    const total = found.data?.total ?? 0
    const [current, setCurrent] = useState(0)

    // One movement at a time: pressed quickly, the arrows go straight to the last one asked for.
    const wanted = useRef<number | null>(null)
    const going = useRef(false)
    async function go(line: number) {
        wanted.current = line
        if (going.current) return
        going.current = true
        try {
            while (wanted.current !== null) {
                const next = wanted.current
                wanted.current = null
                await onGo(next)
            }
        } finally {
            going.current = false
        }
    }
    function show(index: number) {
        const line = lines[index]
        if (line === undefined) return
        setCurrent(index)
        onFind({ words, line: line.id })
        void go(line.id)
    }
    /** Around the ends, it goes on from the other one. */
    const move = (by: number) => show((current + by + lines.length) % lines.length)
    const onResults = useEffectEvent(() => {
        if (lines.length > 0) show(0)
        else onFind({ words, line: undefined })
    })
    const answer = settled ? found.data : undefined
    useEffect(() => {
        if (answer !== undefined || words === '') onResults()
    }, [answer, words])

    useEffect(() => field.current?.focus(), [field])

    const result =
        words === '' || typed.trim() === ''
            ? ''
            : found.isError
              ? m.search_failed()
              : !settled || found.data === undefined
                ? ''
                : lines.length === 0
                  ? m.search_empty()
                  : m.preview_gallery_position({
                        position: formatNumber(current + 1, locale),
                        count:
                            formatNumber(Math.min(total, foundLinesMax), locale) +
                            (total > foundLinesMax ? '+' : ''),
                    })
    return (
        <search
            aria-label={m.dot_find_label()}
            className="absolute end-3 top-1 flex w-[min(25rem,calc(100%-1.5rem))] items-center rounded-md bg-popover p-1 shadow-md ring-1 ring-foreground/10"
            onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented) return
                event.preventDefault()
                onClose()
            }}>
            <input
                ref={field}
                // The bar has its own way out, and no other cross.
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                dir="auto"
                value={typed}
                aria-label={m.dot_find_label()}
                placeholder={m.dot_find_label()}
                className="h-8 min-w-0 flex-1 bg-transparent px-2 text-base outline-none placeholder:text-muted-foreground md:text-sm"
                onChange={event => setTyped(event.target.value)}
                onKeyDown={event => {
                    if (event.nativeEvent.isComposing || lines.length === 0) return
                    const by =
                        event.key === 'ArrowUp' || (event.key === 'Enter' && !event.shiftKey)
                            ? 1
                            : event.key === 'ArrowDown' || event.key === 'Enter'
                              ? -1
                              : 0
                    if (by === 0) return
                    event.preventDefault()
                    move(by)
                }}
            />
            <span
                role="status"
                className="shrink-0 px-1.5 text-xs text-muted-foreground tabular-nums">
                {result}
            </span>
            <IconButton
                label={m.dot_find_older()}
                shortcut="↵"
                variant="ghost"
                size="icon-sm"
                disabled={lines.length === 0}
                onClick={() => move(1)}>
                <AltArrowUpIcon aria-hidden="true" />
            </IconButton>
            <IconButton
                label={m.dot_find_newer()}
                shortcut="⇧ ↵"
                variant="ghost"
                size="icon-sm"
                disabled={lines.length === 0}
                onClick={() => move(-1)}>
                <AltArrowDownIcon aria-hidden="true" />
            </IconButton>
            <DayPicker since={since} readingAt={readingAt} onDay={onDay} />
            <IconButton
                label={m.common_close()}
                shortcut="Esc"
                variant="ghost"
                size="icon-sm"
                onClick={onClose}>
                <CloseIcon aria-hidden="true" />
            </IconButton>
        </search>
    )
}

function DayPicker({
    since,
    readingAt,
    onDay,
}: {
    readonly since: number
    readonly readingAt: () => number
    readonly onDay: (at: number) => void
}) {
    const [at, setAt] = useState<number | null>(null)
    const locale = getLocale()
    const timeZone = getBrowserTimeZone()
    const calendarLocale = calendarLocales[locale]
    const label = (date: Date, pattern: string, options: Intl.DateTimeFormatOptions) =>
        pickerCalendarLabel(date, pattern, options, { calendarLocale, locale, timeZone })
    const [first, today, shown] = [since, Date.now(), at ?? since].map(
        time => new TZDate(time, timeZone)
    )
    return (
        <Popover open={at !== null} onOpenChange={open => setAt(open ? readingAt() : null)}>
            <PopoverTrigger
                render={
                    <IconButton
                        label={m.calendar_go_to_date()}
                        variant="ghost"
                        size="icon-sm"
                        aria-haspopup="dialog">
                        <CalendarMinimalisticIcon aria-hidden="true" />
                    </IconButton>
                }
            />
            <PopoverContent
                align="end"
                className="w-fit max-w-[calc(100vw-1rem)] bg-popover"
                role="dialog"
                aria-label={m.calendar_go_to_date()}>
                <Calendar
                    dir={localeDir(locale)}
                    captionLayout="dropdown"
                    mode="single"
                    required
                    selected={shown!}
                    defaultMonth={shown!}
                    onSelect={date => {
                        setAt(null)
                        onDay(
                            new TZDate(
                                date.getFullYear(),
                                date.getMonth(),
                                date.getDate(),
                                timeZone
                            ).getTime()
                        )
                    }}
                    locale={calendarLocale}
                    formatters={{
                        formatDay: date => label(date, 'd', { day: 'numeric' }),
                        formatMonthDropdown: date => label(date, 'MMM', { month: 'short' }),
                        formatWeekdayName: pickerWeekdayLabel,
                        formatYearDropdown: date => label(date, 'yyyy', { year: 'numeric' }),
                    }}
                    weekStartsOn={1}
                    timeZone={timeZone}
                    startMonth={first!}
                    endMonth={today!}
                    disabled={[{ before: first! }, { after: today! }]}
                    autoFocus
                />
            </PopoverContent>
        </Popover>
    )
}
