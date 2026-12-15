import { enUS, type Locale } from 'date-fns/locale'

/**
 * Urdu names for the calendar (audit C5). `date-fns` ships no Urdu locale, and the
 * calendar only asks a locale for names, format shapes and the week's first day, so
 * every name comes from the platform's own locale data through `Intl` rather than
 * from a table kept by hand. Matching and ordinals, which Urdu does not change,
 * stay with `enUS`.
 *
 * Without this, an `ur` reader got English month and weekday labels beside labels
 * that were already Urdu.
 */

type FormatWidth = 'full' | 'long' | 'medium' | 'short' | 'any'
type NameWidth = 'long' | 'short' | 'narrow'
type DayPeriodName =
    | 'am'
    | 'pm'
    | 'midnight'
    | 'noon'
    | 'morning'
    | 'afternoon'
    | 'evening'
    | 'night'

// 1 January 2023 is a Sunday, so the run starts on the week's first day.
const WEEK_START = Date.UTC(2023, 0, 1)
const ONE_DAY = 86_400_000

function monthNames(width: NameWidth): readonly string[] {
    const formatter = new Intl.DateTimeFormat('ur', { month: width, timeZone: 'UTC' })
    return Array.from({ length: 12 }, (_, month) => formatter.format(Date.UTC(2023, month, 1)))
}

function dayNames(width: NameWidth): readonly string[] {
    const formatter = new Intl.DateTimeFormat('ur', { weekday: width, timeZone: 'UTC' })
    return Array.from({ length: 7 }, (_, day) => formatter.format(WEEK_START + day * ONE_DAY))
}

/** The clock's am/pm, which Urdu writes the way many locales do. */
function amPm(hour: number): string {
    return (
        new Intl.DateTimeFormat('ur', { hour: 'numeric', hour12: true, timeZone: 'UTC' })
            .formatToParts(WEEK_START + hour * 3_600_000)
            .find(part => part.type === 'dayPeriod')?.value ?? ''
    )
}

/**
 * The named parts of a day. Asking for a day period by width gives the period's own
 * name; `midnight` and `noon` have no separate Urdu word here, so they read as the
 * nearest named part. No calendar pattern on this surface asks for either.
 */
function namedPart(hour: number, width: 'narrow' | 'short' | 'long'): string {
    return (
        new Intl.DateTimeFormat('ur', {
            dayPeriod: width,
            hour: 'numeric',
            hour12: true,
            timeZone: 'UTC',
        })
            .formatToParts(WEEK_START + hour * 3_600_000)
            .find(part => part.type === 'dayPeriod')?.value ?? ''
    )
}

const months: Record<NameWidth, readonly string[]> = {
    long: monthNames('long'),
    narrow: monthNames('narrow'),
    short: monthNames('short'),
}
const days: Record<NameWidth, readonly string[]> = {
    long: dayNames('long'),
    narrow: dayNames('narrow'),
    short: dayNames('short'),
}
const dayPeriods: Record<DayPeriodName, string> = {
    am: amPm(9),
    pm: amPm(21),
    midnight: namedPart(0, 'narrow'),
    noon: namedPart(12, 'narrow'),
    morning: namedPart(9, 'narrow'),
    afternoon: namedPart(15, 'narrow'),
    evening: namedPart(19, 'narrow'),
    night: namedPart(23, 'narrow'),
}

function pick(names: readonly string[], index: number): string {
    return names[((index % names.length) + names.length) % names.length] ?? ''
}

/** `date-fns` asks for five widths; Urdu keeps three and reads the rest as the nearest. */
function nameKey(width?: string): NameWidth {
    if (width === 'narrow') return 'narrow'
    if (width === 'short' || width === 'abbreviated') return 'short'
    return 'long'
}

/** Urdu writes the day before the month and keeps the 12-hour clock. */
function dateShape(options: { readonly width?: FormatWidth }): string {
    if (options.width === 'full') return 'EEEE d MMMM y'
    if (options.width === 'long') return 'd MMMM y'
    if (options.width === 'medium') return 'd MMM y'
    return 'dd/MM/yyyy'
}

function timeShape(options: { readonly width?: FormatWidth }): string {
    if (options.width === 'full') return 'h:mm:ss a zzzz'
    if (options.width === 'long') return 'h:mm:ss a z'
    if (options.width === 'medium') return 'h:mm:ss a'
    return 'h:mm a'
}

export const urduLocale: Locale = {
    ...enUS,
    code: 'ur',
    formatLong: {
        date: dateShape,
        dateTime: options => `${dateShape(options)} ${timeShape(options)}`,
        time: timeShape,
    },
    localize: {
        ...enUS.localize,
        day: (day, options) => pick(days[nameKey(options?.width)], day),
        dayPeriod: period => dayPeriods[period],
        month: (month, options) => pick(months[nameKey(options?.width)], month),
        ordinalNumber: value => `${value}`,
    },
    options: {
        firstWeekContainsDate: 1,
        weekStartsOn: 0,
    },
}
