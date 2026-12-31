import { TZDate } from '@date-fns/tz'
import { Button } from '@postdot/ui/components/button'
import { Calendar, calendarLocales } from '@postdot/ui/components/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { useState } from 'react'

import { pickerCalendarLabel, pickerWeekdayLabel } from '@/components/date-time-picker'
import { getBrowserTimeZone } from '@/lib/date-time'
import { dayLabel } from '@/lib/dots'
import { localeDir } from '@/lib/locale-direction'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

/** The day being read, over an old part of the conversation; pressed, it leads to another one. */
export function DotDayFinder({
    at,
    since,
    onDay,
}: {
    readonly at: number
    /** When the conversation began. */
    readonly since: number
    /** The first moment of the day they chose. */
    readonly onDay: (at: number) => void
}) {
    const [open, setOpen] = useState(false)
    const locale = getLocale()
    const timeZone = getBrowserTimeZone()
    const calendarLocale = calendarLocales[locale]
    const label = (date: Date, pattern: string, options: Intl.DateTimeFormatOptions) =>
        pickerCalendarLabel(date, pattern, options, { calendarLocale, locale, timeZone })
    const day = dayLabel(at, locale)
    const [first, today, shown] = [since, Date.now(), at].map(time => new TZDate(time, timeZone))
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <Button
                        variant="secondary"
                        size="sm"
                        aria-label={m.dot_day_button({ day })}
                        className="shadow-sm">
                        {day}
                        <AltArrowDownIcon aria-hidden="true" className="size-3.5" />
                    </Button>
                }
            />
            <PopoverContent
                align="center"
                className="w-fit max-w-[calc(100vw-1rem)] bg-popover"
                role="dialog"
                aria-label={m.dot_day_button({ day })}>
                <Calendar
                    dir={localeDir(locale)}
                    captionLayout="dropdown"
                    mode="single"
                    selected={shown}
                    defaultMonth={shown}
                    onSelect={date => {
                        setOpen(false)
                        if (date !== undefined)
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
