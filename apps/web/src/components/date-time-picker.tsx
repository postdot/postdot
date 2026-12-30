import { TZDate } from '@date-fns/tz'
import { Button } from '@postdot/ui/components/button'
import { Calendar, calendarLocales } from '@postdot/ui/components/calendar'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { format, type Locale as DateFnsLocale } from 'date-fns'
import { useEffect, useMemo, useState } from 'react'

import {
    formatClockTime,
    getZonedDateTimeParts,
    parseClockTime,
    parseDateTimeLocal,
    projectZoneSuffix,
} from '@/lib/date-time'
import {
    calendarForLocale,
    formatCivilCalendarDate,
    formatDateTime,
    localizeDigits,
    usesTwelveHourClock,
    WEEKDAY_LABEL_FORMAT,
} from '@/lib/format'
import { localeDir } from '@/lib/locale-direction'
import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'

/**
 * One weekday's name in the picker's weekday row: the same name the project
 * calendar's month header prints, from the shared constant, so one week is never
 * spelled two ways on two grids a click apart (QA1A-16).
 */
export function pickerWeekdayLabel(weekday: Date, options?: { locale?: DateFnsLocale }): string {
    return format(weekday, WEEKDAY_LABEL_FORMAT, { locale: options?.locale })
}

/**
 * One date label in the picker's grid or in its month and year dropdowns, in the
 * locale's own calendar and digits. date-fns renders Latin digits in every locale
 * and knows only the Gregorian calendar, so the Gregorian path writes date-fns'
 * label in the locale's pinned digits and every other calendar comes from Intl —
 * the same rule the project calendar follows (#479).
 */
export function pickerCalendarLabel(
    date: Date,
    pattern: string,
    civilOptions: Intl.DateTimeFormatOptions,
    options: {
        readonly calendarLocale?: DateFnsLocale
        readonly locale: string
        readonly timeZone: string
    }
): string {
    const calendarSystem = calendarForLocale(options.locale)
    if (calendarSystem !== 'gregory') {
        return formatCivilCalendarDate(
            date,
            options.timeZone,
            options.locale,
            calendarSystem,
            civilOptions
        )
    }
    return localizeDigits(format(date, pattern, { locale: options.calendarLocale }), options.locale)
}

interface CivilDateTime {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
}

export interface DateTimePickerProps {
    /** Ids of the messages that explain this field's state, such as a past time. */
    readonly ariaDescribedBy?: string
    readonly ariaInvalid?: boolean
    readonly autoFocus?: boolean
    readonly clearLabel?: string
    readonly commitTimeOnBlur?: boolean
    readonly dateLabel: string
    readonly disabled?: boolean
    readonly displayLocale?: string
    readonly id: string
    readonly locale?: Locale
    readonly onChange: (value: string) => void
    /** Which side of the trigger the calendar opens on. Dialogs open it upward so the footer stays reachable (PUB-07). */
    readonly popoverSide?: 'bottom' | 'top'
    readonly placeholder: string
    readonly required?: boolean
    readonly timeLabel: string
    readonly timeZone: string
    readonly value: string
}

export function DateTimePicker({
    ariaDescribedBy,
    ariaInvalid = false,
    autoFocus = false,
    clearLabel,
    commitTimeOnBlur = false,
    dateLabel,
    disabled = false,
    displayLocale,
    id,
    locale = 'en',
    onChange,
    popoverSide = 'bottom',
    placeholder,
    required = false,
    timeLabel,
    timeZone,
    value,
}: DateTimePickerProps) {
    const [open, setOpen] = useState(false)
    const parsedValue = useMemo(() => parseCivilDateTime(value), [value])
    const today = useMemo(() => todayInTimeZone(timeZone), [timeZone])
    const lastSelectableMonth = useMemo(
        () => makeTimeZoneDate(today.getFullYear() + 10, 12, 31, timeZone),
        [today, timeZone]
    )
    const selectedDate = useMemo(
        () =>
            parsedValue === null
                ? undefined
                : makeTimeZoneDate(parsedValue.year, parsedValue.month, parsedValue.day, timeZone),
        [parsedValue, timeZone]
    )
    const [visibleMonth, setVisibleMonth] = useState<Date>(selectedDate ?? today)
    const timeLocale = displayLocale ?? locale
    const twelveHour = usesTwelveHourClock(timeLocale)
    const [draftTime, setDraftTime] = useState(() => formatTime(parsedValue))
    const [timeInput, setTimeInput] = useState(() =>
        formatClockTime(formatTime(parsedValue), timeLocale)
    )

    useEffect(() => {
        const nextTime = formatTime(parsedValue)
        setDraftTime(nextTime)
        setTimeInput(formatClockTime(nextTime, timeLocale))
    }, [parsedValue, timeLocale])

    const formattedValue = formatDisplayValue(value, parsedValue, displayLocale ?? locale, timeZone)
    const calendarLocale = calendarLocales[locale]

    function pickerDateLabel(
        date: Date,
        pattern: string,
        civilOptions: Intl.DateTimeFormatOptions
    ) {
        return pickerCalendarLabel(date, pattern, civilOptions, {
            calendarLocale,
            locale,
            timeZone,
        })
    }

    function handleOpenChange(nextOpen: boolean) {
        setOpen(nextOpen)
        if (nextOpen) setVisibleMonth(selectedDate ?? today)
    }

    function updateDate(date: Date | undefined) {
        if (date === undefined) return
        const parts = getZonedDateTimeParts(date.getTime(), timeZone)
        // ADR-103 §6: a schedule never defaults to a time already past.
        const nextTime = futureTimeOn(parts, draftTime || '09:00', timeZone)
        onChange(formatCivilDateTime(parts.year, parts.month, parts.day, nextTime))
    }

    function updateTime(nextTime: string, keepInput = false) {
        setDraftTime(nextTime)
        if (!keepInput) setTimeInput(formatClockTime(nextTime, timeLocale))
        if (parsedValue === null) return
        onChange(
            formatCivilDateTime(parsedValue.year, parsedValue.month, parsedValue.day, nextTime)
        )
    }

    function handleTimeInputChange(nextValue: string) {
        // A 24-hour locale keeps the HH:mm mask; a 12-hour locale lets people
        // type "1:41 pm" and is read once complete (ADR-103 §7).
        const nextInput = twelveHour ? nextValue.slice(0, 9) : formatTimeInput(nextValue)
        setTimeInput(nextInput)
        const parsed = twelveHour
            ? /[ap]/i.test(nextInput)
                ? parseClockTime(nextInput)
                : null
            : parseTimeInput(nextInput)
        if (parsed !== null && !commitTimeOnBlur) updateTime(parsed, true)
    }

    function commitTimeInput() {
        const nextTime = parseClockTime(timeInput)
        if (nextTime === null) {
            setTimeInput(formatClockTime(draftTime, timeLocale))
            return
        }
        updateTime(nextTime)
    }

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <PopoverTrigger
                render={
                    <Button
                        id={id}
                        type="button"
                        variant="ghost"
                        disabled={disabled}
                        autoFocus={autoFocus}
                        aria-expanded={open}
                        aria-describedby={ariaDescribedBy}
                        aria-haspopup="dialog"
                        aria-invalid={ariaInvalid || undefined}
                        aria-required={required || undefined}
                        className={cn(
                            'h-10 w-full justify-between bg-surface-field px-3 text-start font-normal text-foreground shadow-none hover:bg-surface-field-hover aria-expanded:bg-surface-field-hover',
                            !formattedValue && 'text-muted-foreground',
                            ariaInvalid && 'bg-destructive/5 text-destructive-foreground'
                        )}>
                        <span className="min-w-0 truncate">{formattedValue || placeholder}</span>
                        <CalendarMinimalisticIcon aria-hidden="true" className="size-4" />
                    </Button>
                }
            />
            <PopoverContent
                align="start"
                side={popoverSide}
                className="w-fit max-w-[calc(100vw-1rem)] bg-popover"
                role="dialog"
                aria-label={dateLabel}>
                <p
                    className="mb-2 max-w-64 break-words text-xs text-muted-foreground"
                    data-schedule-time-zone="true">
                    {m.date_time_picker_time_zone({ timeZone }, { locale })}
                </p>
                <Calendar
                    dir={localeDir(locale)}
                    captionLayout="dropdown"
                    mode="single"
                    selected={selectedDate}
                    onSelect={updateDate}
                    month={visibleMonth}
                    onMonthChange={setVisibleMonth}
                    locale={calendarLocale}
                    // One weekday name for the picker and the month grid beside it
                    // (QA1A-16); the picker's own default is the narrow form, which
                    // shortens Persian weekdays to a letter and a digit, and a reader
                    // takes that row for day numbers instead of weekday names.
                    formatters={{
                        formatDay: date => pickerDateLabel(date, 'd', { day: 'numeric' }),
                        formatMonthDropdown: date =>
                            pickerDateLabel(date, 'MMM', { month: 'short' }),
                        formatWeekdayName: pickerWeekdayLabel,
                        formatYearDropdown: date =>
                            pickerDateLabel(date, 'yyyy', { year: 'numeric' }),
                    }}
                    // One week start everywhere, like the project calendar (ADR-103 §7).
                    weekStartsOn={1}
                    timeZone={timeZone}
                    today={today}
                    startMonth={today}
                    endMonth={lastSelectableMonth}
                    disabled={disabled ? true : { before: today }}
                    autoFocus
                />
                <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-surface-inset/45 px-2.5 py-2">
                    <label
                        htmlFor={`${id}-time`}
                        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <ClockCircleIcon aria-hidden="true" className="size-4" />
                        {timeLabel}
                    </label>
                    <Input
                        id={`${id}-time`}
                        type="text"
                        inputMode={twelveHour ? 'text' : 'numeric'}
                        autoComplete="off"
                        maxLength={twelveHour ? 9 : 5}
                        placeholder={formatClockTime('09:00', timeLocale)}
                        value={timeInput}
                        onChange={event => handleTimeInputChange(event.target.value)}
                        onBlur={commitTimeInput}
                        onFocus={event => event.currentTarget.select()}
                        onKeyDown={event => {
                            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                                // Like a native time field: arrows step the minute, so the
                                // field stays editable from the keyboard alone (PUB-06).
                                event.preventDefault()
                                const current = parseClockTime(timeInput) ?? draftTime
                                const [hour = 0, minute = 0] = current.split(':').map(Number)
                                const stepped =
                                    hour * 60 + minute + (event.key === 'ArrowUp' ? 1 : -1)
                                const wrapped = ((stepped % 1440) + 1440) % 1440
                                updateTime(
                                    `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`
                                )
                                return
                            }
                            if (event.key === 'Enter') {
                                // Enter ends the choice: on a phone the open picker covers the
                                // dialog's own button.
                                event.preventDefault()
                                commitTimeInput()
                                if (parsedValue !== null) setOpen(false)
                            }
                        }}
                        disabled={disabled}
                        aria-label={timeLabel}
                        className={cn(
                            'h-8 bg-surface-field px-2 text-center text-sm tabular-nums',
                            twelveHour ? 'w-24' : 'w-[5.5rem]'
                        )}
                    />
                </div>
                {clearLabel && value !== '' ? (
                    <div className="mt-2 flex justify-end">
                        <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={disabled}
                            onClick={() => {
                                onChange('')
                                setOpen(false)
                            }}>
                            {clearLabel}
                        </Button>
                    </div>
                ) : null}
            </PopoverContent>
        </Popover>
    )
}

function parseCivilDateTime(value: string): CivilDateTime | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
    if (match === null) return null

    const parts = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5]),
    }
    if (
        parts.month < 1 ||
        parts.month > 12 ||
        parts.day < 1 ||
        parts.day > daysInMonth(parts.year, parts.month) ||
        parts.hour < 0 ||
        parts.hour > 23 ||
        parts.minute < 0 ||
        parts.minute > 59
    ) {
        return null
    }
    return parts
}

function formatCivilDateTime(year: number, month: number, day: number, time: string) {
    return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}T${time}`
}

function formatTime(parts: CivilDateTime | null) {
    if (parts === null) return '09:00'
    return `${parts.hour.toString().padStart(2, '0')}:${parts.minute.toString().padStart(2, '0')}`
}

function formatTimeInput(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4)
    if (digits.length <= 2) return digits
    return `${digits.slice(0, 2)}:${digits.slice(2)}`
}

function parseTimeInput(value: string) {
    const match = /^(\d{2}):(\d{2})$/.exec(value)
    if (match === null) return null

    const hour = Number(match[1])
    const minute = Number(match[2])
    if (hour > 23 || minute > 59) return null
    return `${match[1]}:${match[2]}`
}

function formatDisplayValue(
    value: string,
    parts: CivilDateTime | null,
    locale: string,
    timeZone: string
) {
    if (parts === null) return value
    // The civil parts are project wall time, encoded as UTC only so the suffix-free
    // formatter prints them verbatim. The label names the real project zone, and
    // only when it differs from the viewer's — never the UTC stand-in.
    const timestamp = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
    // The suffix compares offsets at the chosen instant, not at the UTC stand-in.
    const instant = parseDateTimeLocal(value, timeZone)
    return (
        formatDateTime(timestamp, 'UTC', locale === 'fr' ? 'fr-FR' : locale) +
        projectZoneSuffix(timeZone, undefined, typeof instant === 'number' ? instant : timestamp)
    )
}

/** Keeps `time` unless it is already past on the chosen day, then takes the next full hour. */
function futureTimeOn(
    day: { readonly year: number; readonly month: number; readonly day: number },
    time: string,
    timeZone: string
) {
    const now = getZonedDateTimeParts(Date.now(), timeZone)
    const sameDay = now.year === day.year && now.month === day.month && now.day === day.day
    const [hour = 0, minute = 0] = time.split(':').map(Number)
    if (!sameDay || hour * 60 + minute > now.hour * 60 + now.minute) return time
    const nextHour = Math.min(23, now.hour + 1)
    return `${String(nextHour).padStart(2, '0')}:${nextHour === now.hour ? '59' : '00'}`
}

function todayInTimeZone(timeZone: string) {
    const parts = getZonedDateTimeParts(Date.now(), timeZone)
    return makeTimeZoneDate(parts.year, parts.month, parts.day, timeZone)
}

function makeTimeZoneDate(year: number, month: number, day: number, timeZone: string) {
    try {
        return new TZDate(year, month - 1, day, timeZone)
    } catch {
        return new TZDate(year, month - 1, day, 'UTC')
    }
}

function daysInMonth(year: number, month: number) {
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    if (month === 2) return leapYear ? 29 : 28
    return [4, 6, 9, 11].includes(month) ? 30 : 31
}
