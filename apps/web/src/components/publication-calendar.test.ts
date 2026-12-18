import { afterAll, describe, expect, test } from 'bun:test'

import { ar, faIR, fr, type Locale } from 'date-fns/locale'

import { pickerCalendarLabel, pickerWeekdayLabel } from '@/components/date-time-picker'
import { createCalendarI18n, monthJumpCursor } from '@/components/publication-calendar'
import { monthDayHeaderLabel } from '@/components/reui/event-calendar/event-calendar-month-view'
import { getZonedDateTimeParts } from '@/lib/date-time'
import { calendarForLocale, localizeDigits } from '@/lib/format'

/** The zone this machine runs in, put back after a test borrows another one. */
const HOME_ZONE = process.env.TZ

afterAll(() => {
    if (HOME_ZONE === undefined) delete process.env.TZ
    else process.env.TZ = HOME_ZONE
})

/** The calendar day of a moment as one zone reads it. */
function civilDay(date: Date, timeZone: string) {
    const parts = getZonedDateTimeParts(date.getTime(), timeZone)
    return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

/** The row a December 2026 Monday-first month opens on: Monday 30 November. */
function firstMonthRow() {
    const monday = new Date(Date.UTC(2026, 10, 30, 12))
    return Array.from(
        { length: 7 },
        (_, offset) => new Date(monday.getTime() + offset * 86_400_000)
    )
}

/** The month title a locale prints for one month, as the calendar title builds it. */
function monthTitle(locale: string, year: number, month: number) {
    return new Intl.DateTimeFormat(locale, {
        month: 'long',
        numberingSystem: locale === 'ar' ? 'arab' : locale === 'fa' ? 'arabext' : 'latn',
        timeZone: 'UTC',
        year: 'numeric',
    }).format(new Date(Date.UTC(year, month, 1, 12)))
}

/** A weekday name without its punctuation or its article, for comparison. */
function bareWeekday(name: string) {
    return name.replace(/[.،]/g, '').replace(/^ال/, '').toLowerCase()
}

const CALENDAR_LOCALES: readonly [string, Locale][] = [
    ['ar', ar],
    ['fa', faIR],
    ['fr', fr],
]

describe('calendar month jump', () => {
    test('opens the month that was picked, from a browser zone ahead of the project', () => {
        process.env.TZ = 'Europe/Paris'

        const cursor = monthJumpCursor(2026, 10, 'UTC')

        expect(civilDay(cursor, 'UTC')).toBe('2026-11-01')
        // Midnight on the 1st in the browser's zone is still the last day of the
        // month before it in the project, which is how picking one month opened the
        // one before it (QA2A-1).
        expect(civilDay(new Date(2026, 10, 1), 'UTC')).toBe('2026-10-31')
    })

    test('opens the month that was picked, from a browser zone a day ahead of the project', () => {
        process.env.TZ = 'Pacific/Kiritimati'

        const cursor = monthJumpCursor(2026, 10, 'Pacific/Honolulu')

        expect(civilDay(cursor, 'Pacific/Honolulu')).toBe('2026-11-01')
    })

    test('opens the month that was picked across a year boundary', () => {
        process.env.TZ = 'Pacific/Kiritimati'

        expect(civilDay(monthJumpCursor(2027, 0, 'UTC'), 'UTC')).toBe('2027-01-01')
    })

    test('lands on the 1st at noon when the project zone moves its clocks at midnight', () => {
        // Santiago starts daylight time at 00:00, so the first moment of 6 September
        // 2026 does not exist there; the cursor reads the same civil day regardless.
        process.env.TZ = 'Europe/Paris'

        const parts = getZonedDateTimeParts(
            monthJumpCursor(2026, 8, 'America/Santiago').getTime(),
            'America/Santiago'
        )

        expect(parts).toMatchObject({ day: 1, hour: 12, month: 9, year: 2026 })
    })

    test('names the month that was picked in the title', () => {
        process.env.TZ = 'Europe/Paris'
        const cursor = monthJumpCursor(2026, 10, 'UTC')
        const title = createCalendarI18n('fr', 'UTC').functions.formatTitle('month', {
            activeRange: { start: cursor, end: cursor },
            date: cursor,
        })

        // The title names the month the cursor landed in, not the one before it.
        expect(title).toBe(monthTitle('fr', 2026, 10))
        expect(title).not.toBe(monthTitle('fr', 2026, 9))
    })
})

describe('calendar weekday names', () => {
    test('the month header names each column its own weekday', () => {
        for (const [localeCode, calendarLocale] of CALENDAR_LOCALES) {
            const pattern = createCalendarI18n(localeCode, 'UTC').formats.monthDayHeader
            const platform = new Intl.DateTimeFormat(localeCode, {
                timeZone: 'UTC',
                weekday: 'long',
            })

            for (const day of firstMonthRow()) {
                const label = monthDayHeaderLabel(day, {
                    locale: calendarLocale,
                    localeCode,
                    pattern,
                    timeZone: 'UTC',
                })

                // A short weekday is the opening of the long one, so every column
                // header belongs to the column under it, in the order the rows run.
                expect(bareWeekday(platform.format(day)).startsWith(bareWeekday(label))).toBe(true)
            }
        }
    })

    test('no weekday header reads as a day number', () => {
        // The form the grid printed before this fix, `۲ش` for a Tuesday: a reader
        // takes the header for the row of day numbers under it (QA2B-2).
        expect(
            monthDayHeaderLabel(firstMonthRow()[1] as Date, {
                locale: faIR,
                localeCode: 'fa',
                pattern: 'EEEEEE',
                timeZone: 'UTC',
            })
        ).toMatch(/[\u06f0-\u06f9]/)

        for (const [localeCode, calendarLocale] of CALENDAR_LOCALES) {
            const formats = createCalendarI18n(localeCode, 'UTC').formats

            // One weekday name at every column width, so a narrow header cannot
            // shorten Persian into `۱ش` and sit where a day number belongs (QA2B-2).
            expect(formats.monthDayHeaderNarrow).toBe(formats.monthDayHeader)

            for (const day of firstMonthRow()) {
                for (const pattern of [formats.monthDayHeader, formats.monthDayHeaderNarrow]) {
                    const label = monthDayHeaderLabel(day, {
                        locale: calendarLocale,
                        localeCode,
                        pattern,
                        timeZone: 'UTC',
                    })

                    expect(label).not.toMatch(/[0-9\u0660-\u0669\u06f0-\u06f9]/)
                }
            }
        }
    })

    test('the picker spells a week exactly as the month grid does', () => {
        for (const [localeCode, calendarLocale] of CALENDAR_LOCALES) {
            const pattern = createCalendarI18n(localeCode, 'UTC').formats.monthDayHeader

            for (const day of firstMonthRow()) {
                expect(pickerWeekdayLabel(day, { locale: calendarLocale })).toBe(
                    monthDayHeaderLabel(day, {
                        locale: calendarLocale,
                        localeCode,
                        pattern,
                        timeZone: 'UTC',
                    })
                )
            }
        }
    })

    test('the picker’s day numbers read in the locale’s own digits and calendar', () => {
        const day = new Date(Date.UTC(2026, 11, 14, 12))

        for (const [localeCode, calendarLocale] of CALENDAR_LOCALES) {
            // Intl is the reference: the locale's calendar says which day of the month
            // this is, and the locale's pinned digits say how it is written.
            const reference = new Intl.DateTimeFormat('en-US', {
                calendar: calendarForLocale(localeCode),
                day: 'numeric',
                numberingSystem: 'latn',
                timeZone: 'UTC',
            }).format(day)

            expect(
                pickerCalendarLabel(
                    day,
                    'd',
                    { day: 'numeric' },
                    {
                        calendarLocale,
                        locale: localeCode,
                        timeZone: 'UTC',
                    }
                )
            ).toBe(localizeDigits(reference, localeCode))
        }

        // Persian reads the day and the year of its own solar month, never the
        // Gregorian ones the grid would otherwise print beside a Persian title.
        expect(
            pickerCalendarLabel(
                day,
                'yyyy',
                { year: 'numeric' },
                {
                    calendarLocale: faIR,
                    locale: 'fa',
                    timeZone: 'UTC',
                }
            )
        ).toMatch(/^[۰-۹]{4}$/)
        expect(
            pickerCalendarLabel(
                day,
                'd',
                { day: 'numeric' },
                {
                    calendarLocale: faIR,
                    locale: 'fa',
                    timeZone: 'UTC',
                }
            )
        ).not.toBe(localizeDigits('14', 'fa'))
    })
})
