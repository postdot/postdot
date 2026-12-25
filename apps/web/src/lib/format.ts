// The zone labels below are quoted in the reader's own language.
// cspell:ignore centrale heure Parigi
import { TZDate } from '@date-fns/tz'

import { isRtlLocale } from './locale-direction'

const numberFormatters = new Map<string, Intl.NumberFormat>()
const instantFormatters = new Map<string, Intl.DateTimeFormat>()
const yearFormatters = new Map<string, Intl.DateTimeFormat>()
const yearNumberFormatters = new Map<string, Intl.NumberFormat>()
const zoneOffsetFormatters = new Map<string, Intl.DateTimeFormat>()

const pinnedNumberingSystems: Record<string, string> = {
    ar: 'arab',
    fa: 'arabext',
    ur: 'latn',
}

/**
 * The one numbering system a locale uses everywhere in Studio (ADR-103 §7):
 * Arabic in Arabic-Indic digits, Persian in extended Arabic-Indic, every
 * other locale in Latin digits. Bare-tag Intl defaults differ between
 * engines (some resolve `ar` to Latin digits), which split counts from
 * calendar and composer times, so the choice is made here once, as the
 * mobile app makes it per locale.
 */
export function numberingSystemForLocale(locale: string): string {
    return pinnedNumberingSystems[locale.split('-')[0] ?? locale] ?? 'latn'
}

/** A number formatter in the locale's pinned digits. Every display path goes through here. */
export function createNumberFormatter(
    locale: string,
    options?: Intl.NumberFormatOptions
): Intl.NumberFormat {
    return new Intl.NumberFormat(locale, {
        ...options,
        numberingSystem: options?.numberingSystem ?? numberingSystemForLocale(locale),
    })
}

/** A date-time formatter in the locale's pinned digits. Every display path goes through here. */
export function createDateTimeFormatter(
    locale: string,
    options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
    return new Intl.DateTimeFormat(locale, {
        ...options,
        numberingSystem: options.numberingSystem ?? numberingSystemForLocale(locale),
    })
}

/**
 * Names joined the way a locale joins them. Each name is isolated: beside Arabic words, a
 * Latin name would otherwise pull its neighbors and the separators out of order.
 */
export function formatList(
    items: readonly string[],
    locale: string,
    type: 'conjunction' | 'unit' = 'conjunction'
): string {
    const list = new Intl.ListFormat(locale, {
        style: type === 'unit' ? 'short' : 'long',
        type,
    })
    if (!isRtlLocale(locale)) return list.format(items)
    return list.format(items.map(item => `\u2068${item}\u2069`))
}

export function formatNumber(value: number, locale: string, options?: Intl.NumberFormatOptions) {
    if (options !== undefined) return createNumberFormatter(locale, options).format(value)

    const cached = numberFormatters.get(locale)
    if (cached !== undefined) return cached.format(value)
    const formatter = createNumberFormatter(locale)
    numberFormatters.set(locale, formatter)
    return formatter.format(value)
}

export function formatBytes(bytes: number, locale: string) {
    if (bytes < 1_024) {
        return createNumberFormatter(locale, {
            style: 'unit',
            unit: 'byte',
            unitDisplay: 'narrow',
        }).format(bytes)
    }
    if (bytes < 1_024 * 1_024) {
        return createNumberFormatter(locale, {
            maximumFractionDigits: 0,
            style: 'unit',
            unit: 'kilobyte',
            unitDisplay: 'short',
        }).format(bytes / 1_024)
    }
    const megabytes = bytes / (1_024 * 1_024)
    return createNumberFormatter(locale, {
        maximumFractionDigits: 1,
        style: 'unit',
        unit: megabytes < 1_024 ? 'megabyte' : 'gigabyte',
        unitDisplay: 'short',
    }).format(megabytes < 1_024 ? megabytes : megabytes / 1_024)
}

/** True when people in this locale read clock times on a 12-hour dial. */
export function usesTwelveHourClock(locale: string): boolean {
    const cycle = createDateTimeFormatter(locale, { hour: 'numeric' }).resolvedOptions().hourCycle
    return cycle === 'h11' || cycle === 'h12'
}

/**
 * The locale's own hour width: "1:41 PM" on a 12-hour dial, "13:41" on a
 * 24-hour one, so no leading zero ever sits beside a plain hour (ADR-103 §7).
 */
export function clockHourStyle(locale: string): 'numeric' | '2-digit' {
    return usesTwelveHourClock(locale) ? 'numeric' : '2-digit'
}

/**
 * The one weekday abbreviation Studio prints, in the month grid's header row and
 * in the picker's weekday row (ADR-103 §7): the locale's short form, the first
 * letters of its weekday name. Never the narrow form, which shortens Persian
 * weekdays to a letter and a digit, and a reader then takes the header for a row
 * of day numbers instead of the weekday above each column (QA1A-16, QA2B-2). A
 * date library that prints a weekday for a person formats with this, so the two
 * rows cannot drift apart.
 */
export const WEEKDAY_LABEL_FORMAT = 'EEE'

/** The Gregorian year a timestamp falls in for one zone, used only to decide the year's display. */
function yearInTimeZone(timestamp: number, timeZone: string) {
    let formatter = yearFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', {
            calendar: 'gregory',
            numberingSystem: 'latn',
            timeZone,
            year: 'numeric',
        })
        yearFormatters.set(timeZone, formatter)
    }
    return formatter.format(new Date(timestamp))
}

function impliesCurrentYear(timestamp: number, timeZone: string) {
    return yearInTimeZone(timestamp, timeZone) === yearInTimeZone(Date.now(), timeZone)
}

const weekdayNameFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * The weekday a picker offers, in the reader's own words and calendar: a fixed reference week
 * read in UTC, so no zone shift can move a label to another day.
 */
export function formatWeekdayName(weekday: number, locale: string): string {
    let formatter = weekdayNameFormatters.get(locale)
    if (formatter === undefined) {
        formatter = createDateTimeFormatter(locale, { weekday: 'long', timeZone: 'UTC' })
        weekdayNameFormatters.set(locale, formatter)
    }
    // 2024-01-07 is a Sunday, so the reference week starts on weekday 0.
    const reference = Date.UTC(2024, 0, 7) + weekday * 24 * 60 * 60 * 1000
    return formatter.format(reference)
}

const clockHourFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * One hour of the day in the reader's own dial: `9 AM` on a 12-hour clock, `09:00` on a 24-hour
 * one, never a 24-hour field inside a 12-hour locale (ADR-103 §7).
 */
export function formatClockHour(hour: number, locale: string): string {
    let formatter = clockHourFormatters.get(locale)
    if (formatter === undefined) {
        formatter = createDateTimeFormatter(locale, {
            hour: clockHourStyle(locale),
            minute: '2-digit',
            timeZone: 'UTC',
        })
        clockHourFormatters.set(locale, formatter)
    }
    return formatter.format(Date.UTC(2024, 0, 7, hour))
}

/** The zone the reader's machine is in: the frame every label is read against. */
export function browserTimeZone(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** Which parts of an instant a label prints. */
export type InstantParts = 'date' | 'date-time' | 'time'

/**
 * How one zone is named after a comma, in one locale. The three shapes exist
 * because the words around them differ: a city takes a preposition
 * (`, heure de Paris`), an abbreviation drops it (`, heure UTC`), and the
 * locale's own name for the zone needs neither (`, heure d'Europe centrale`).
 */
export type ZoneLabel =
    | { readonly kind: 'abbreviation'; readonly text: string }
    | { readonly kind: 'name'; readonly text: string }
    | { readonly kind: 'place'; readonly text: string }

/** Localized words that name a zone after a comma, given its label and locale. */
export type ZoneName = (label: ZoneLabel, locale: string) => string

/**
 * The place part of an IANA zone name, which is what a zone label says:
 * `Europe/Paris` reads `Paris`, `America/Argentina/Buenos_Aires` reads
 * `Buenos Aires`, and `UTC` stays `UTC`.
 */
export function zonePlace(timeZone: string): string {
    return (timeZone.split('/').pop() ?? timeZone).replaceAll('_', ' ')
}

/**
 * Whether a place part names its zone with an abbreviation or an offset (`UTC`,
 * `GMT+3`, `EST5EDT`) rather than with a city (`Paris`, `New York`). A grammar
 * that joins a city with a preposition drops it for an abbreviation, so the two
 * shapes are separate catalog keys rather than one template.
 */
export function isZoneAbbreviation(place: string): boolean {
    return /^[A-Z0-9+-]+$/.test(place) && /[A-Z]/.test(place)
}

const zoneGenericFormatters = new Map<string, Intl.DateTimeFormat>()
const zoneLabels = new Map<string, ZoneLabel>()

/**
 * The locale's own generic name for a zone (`Ora dell'Europa centrale`), which
 * is the only zone name CLDR carries for every locale: it names a metazone by
 * its area rather than by a city.
 */
function zoneGenericName(timeZone: string, locale: string): string {
    const key = `${locale}:${timeZone}`
    let formatter = zoneGenericFormatters.get(key)
    if (formatter === undefined) {
        formatter = createDateTimeFormatter(locale, { timeZone, timeZoneName: 'longGeneric' })
        zoneGenericFormatters.set(key, formatter)
    }
    return (
        formatter
            .formatToParts(new Date(Date.UTC(2024, 0, 15)))
            .find(part => part.type === 'timeZoneName')?.value ?? ''
    )
}

/**
 * How the reader's language names one zone, after the comma `zoneSuffix` adds
 * (ADR-103 §7). The place part of an IANA name is an English place name:
 * `Europe/Paris` is `Paris`, which an Italian reader reads as a foreign word.
 * Intl carries no exemplar city for a zone inside a metazone — it answers
 * `CET` and `Ora dell'Europa centrale` for `Europe/Paris`, never `Parigi` —
 * so every locale but English, which reads the place part correctly, is named
 * with the locale's own generic zone name. An abbreviation keeps its own
 * shape, and a zone Intl knows nothing about keeps the place part as a last
 * resort rather than losing its label.
 */
export function zoneLabel(timeZone: string, locale: string): ZoneLabel {
    const key = `${locale}:${timeZone}`
    const cached = zoneLabels.get(key)
    if (cached !== undefined) return cached

    const place = zonePlace(timeZone)
    const label = readZoneLabel(timeZone, locale, place)
    zoneLabels.set(key, label)
    return label
}

function readZoneLabel(timeZone: string, locale: string, place: string): ZoneLabel {
    if (isZoneAbbreviation(place)) return { kind: 'abbreviation', text: place }
    // The place part is already the English word for it. Declared here rather than
    // imported: this module is read by an e2e spec, where the generated Paraglide
    // runtime does not exist yet.
    if (locale.split('-')[0] === 'en') return { kind: 'place', text: place }
    const generic = zoneGenericName(timeZone, locale)
    if (generic === '') return { kind: 'place', text: place }
    if (isZoneAbbreviation(generic)) return { kind: 'abbreviation', text: generic }
    return { kind: 'name', text: generic }
}

function zoneOffsetAt(timestamp: number, timeZone: string): string {
    let formatter = zoneOffsetFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
        zoneOffsetFormatters.set(timeZone, formatter)
    }
    return (
        formatter.formatToParts(new Date(timestamp)).find(part => part.type === 'timeZoneName')
            ?.value ?? timeZone
    )
}

/** Arabic-script locales join with their own comma, as the Mobile app does. */
function listSeparator(locale: string): string {
    return /^(ar|fa|ur)(-|$)/.test(locale) ? '، ' : ', '
}

/**
 * The words that name a zone after a comma (`, Paris time`), or nothing when the
 * offset the reader's zone shows at that instant equals the offset of the zone
 * the time is written in. Compared by offset, not by name, so two names for one
 * offset (Asia/Kolkata and Asia/Calcutta) stay unlabelled, as PUB-05 requires.
 * Every printed time follows this one rule; a surface that prints an instant in
 * the reader's own zone has nothing to differ from and is never labelled.
 */
export function zoneSuffix(
    timestamp: number,
    timeZone: string,
    locale: string,
    viewerTimeZone: string | undefined,
    zoneName: ZoneName
): string {
    const viewer = viewerTimeZone ?? browserTimeZone()
    if (timeZone === viewer) return ''
    if (zoneOffsetAt(timestamp, timeZone) === zoneOffsetAt(timestamp, viewer)) return ''
    return listSeparator(locale) + zoneName(zoneLabel(timeZone, locale), locale)
}

export interface InstantFormat {
    readonly locale: string
    readonly timeZone: string
    /** Defaults to the date and the clock time together. */
    readonly parts?: InstantParts
    /** A list already grouped by day carries its weekday, as in `Thu 13:41`. */
    readonly weekday?: boolean
    /** Forces the year on or off. By default the current year is implied and omitted. */
    readonly year?: boolean
    /** The reader's zone, defaulting to the browser's. */
    readonly viewerTimeZone?: string
    /** Names the zone after a comma; a label is added only when this is given. */
    readonly zoneName?: ZoneName
}

/**
 * The one answer to how Studio prints an instant (ADR-103 §7, SPEC-010 FMT-01).
 * Date, clock time, or both, come from one field set per locale: day and short
 * month in the locale's own order, the hour width from its own dial, two-digit
 * minutes, and no year when the current one is implied. Showing another year
 * adds the year to that same shape, so a tab, a row, a chip, a toast and a
 * dialog read the same instant the same way.
 *
 * The zone is named by `zoneName`, once, after the locale's comma, and only
 * under the offset rule in `zoneSuffix`. Everything else in Studio calls this
 * through `formatDateTime`, `formatDate`, `formatTime`, or the project wrappers
 * in `./date-time`, which supply the localized words.
 */
export function formatInstant(timestamp: number, format: InstantFormat): string {
    const parts = format.parts ?? 'date-time'
    const weekday = format.weekday === true
    const year =
        parts === 'time' ? false : (format.year ?? !impliesCurrentYear(timestamp, format.timeZone))
    const key = `${format.locale}:${format.timeZone}:${parts}:${weekday ? 'weekday' : 'day'}:${year ? 'year' : 'no-year'}`
    let formatter = instantFormatters.get(key)
    if (formatter === undefined) {
        formatter = createDateTimeFormatter(format.locale, {
            ...(parts === 'time' ? {} : { day: 'numeric' as const, month: 'short' as const }),
            ...(parts === 'date'
                ? {}
                : { hour: clockHourStyle(format.locale), minute: '2-digit' as const }),
            ...(weekday ? { weekday: 'short' as const } : {}),
            ...(year ? { year: 'numeric' as const } : {}),
            timeZone: format.timeZone,
        })
        instantFormatters.set(key, formatter)
    }

    const label = formatter.format(new Date(timestamp))
    if (format.zoneName === undefined) return label
    return (
        label +
        zoneSuffix(
            timestamp,
            format.timeZone,
            format.locale,
            format.viewerTimeZone,
            format.zoneName
        )
    )
}

/** The date and time of an instant, without a zone label. */
export function formatDateTime(timestamp: number, timeZone: string, locale: string) {
    return formatInstant(timestamp, { locale, timeZone })
}

/** The date of an instant, in the shape `formatDateTime` uses for its date part. */
export function formatDate(timestamp: number, timeZone: string, locale: string) {
    return formatInstant(timestamp, { locale, timeZone, parts: 'date' })
}

/** The clock time of an instant, in the shape `formatDateTime` uses for its clock part. */
export function formatTime(timestamp: number, timeZone: string, locale: string) {
    return formatInstant(timestamp, { locale, timeZone, parts: 'time' })
}

/**
 * A bare year, in the locale's own digits and never grouped: a year is a name
 * for a period, not a count, so `2,026` and `2 026` are both wrong (ADR-103 §7).
 * Every surface that prints a year on its own — the month picker's field, an
 * export header, a release line — goes through here, so one locale cannot group
 * the year in one place and print it plainly in another.
 */
export function formatYear(year: number, locale: string) {
    const key = `${locale}:year`
    let formatter = yearNumberFormatters.get(key)
    if (formatter === undefined) {
        formatter = createNumberFormatter(locale, { useGrouping: false })
        yearNumberFormatters.set(key, formatter)
    }
    return formatter.format(year)
}

/**
 * A period title rather than an instant: a month always names its year, because
 * a period has no implied one.
 */
export function formatMonthTitle(date: Date, timeZone: string, locale: string) {
    return createDateTimeFormatter(locale, { month: 'long', year: 'numeric', timeZone }).format(
        date
    )
}

/** A day title for a period view: its weekday and its full date, year included. */
export function formatDayTitle(date: Date, timeZone: string, locale: string) {
    return createDateTimeFormatter(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone,
    }).format(date)
}

/** A range of days in the shared date shape, with the years a period always names. */
export function formatDateRange(start: Date, end: Date, timeZone: string, locale: string) {
    return createDateTimeFormatter(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone,
    }).formatRange(start, end)
}

const localeDigitValues = new Map<string, string>()
for (let digit = 0; digit < 10; digit += 1) {
    localeDigitValues.set(String.fromCodePoint(0x0660 + digit), String(digit))
    localeDigitValues.set(String.fromCodePoint(0x06f0 + digit), String(digit))
}

/** Reads digits typed in Arabic-Indic or extended Arabic-Indic form as Latin digits. */
export function normalizeLocaleDigits(text: string): string {
    return text.replace(
        /[\u0660-\u0669\u06f0-\u06f9]/g,
        character => localeDigitValues.get(character) ?? character
    )
}

/**
 * Writes Latin digits already rendered by a formatter that has no locale
 * digit hook (date-fns renders Latin digits in every locale) in the locale's
 * pinned digits, so calendar day numbers and hour labels match every other
 * Studio count and time. Display text only: machine keys such as
 * `yyyy-MM-dd` must never pass through here.
 */
export function localizeDigits(text: string, locale: string): string {
    const system = numberingSystemForLocale(locale)
    if (system === 'latn') return text
    const zero = system === 'arab' ? 0x0660 : 0x06f0
    return text.replace(/[0-9]/g, digit => String.fromCodePoint(zero + Number(digit)))
}

export interface CivilCalendarParts {
    readonly day: number
    readonly month: number
    readonly year: number
}

const civilPartsFormatters = new Map<string, Intl.DateTimeFormat>()
const civilDateFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * The one calendar system a locale reads: the calendar Intl itself assigns
 * to the locale (Persian for `fa`, Buddhist for `th`, Gregorian elsewhere).
 * Calendar screens follow it whole — month boundaries, day numbers and
 * month stepping — so a title can never name a month the grid below shows
 * in another calendar.
 */
export function calendarForLocale(locale: string): string {
    try {
        return new Intl.DateTimeFormat(locale).resolvedOptions().calendar ?? 'gregory'
    } catch {
        return 'gregory'
    }
}

/** Civil year, month and day of an instant in one calendar system and zone. */
export function getCivilCalendarParts(
    date: Date,
    timeZone: string,
    calendar: string
): CivilCalendarParts {
    const key = `${calendar}:${timeZone}`
    let formatter = civilPartsFormatters.get(key)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', {
            calendar,
            day: 'numeric',
            month: 'numeric',
            numberingSystem: 'latn',
            timeZone,
            year: 'numeric',
        })
        civilPartsFormatters.set(key, formatter)
    }
    const values = new Map(formatter.formatToParts(date).map(part => [part.type, part.value]))
    return {
        day: readCivilPart(values, 'day'),
        month: readCivilPart(values, 'month'),
        year: readCivilPart(values, 'year'),
    }
}

function readCivilPart(parts: ReadonlyMap<string, string>, name: string): number {
    const value = parts.get(name)
    const parsed = value === undefined ? Number.NaN : Number(value)
    if (!Number.isSafeInteger(parsed)) throw new Error(`Missing civil calendar part: ${name}`)
    return parsed
}

function zonedDayStart(timestamp: number, timeZone: string): TZDate {
    const zoned = new TZDate(timestamp, timeZone)
    zoned.setHours(0, 0, 0, 0)
    return zoned
}

function addZonedDays(dayStart: TZDate, amount: number, timeZone: string): TZDate {
    const shifted = new TZDate(dayStart.getTime(), timeZone)
    shifted.setDate(shifted.getDate() + amount)
    shifted.setHours(0, 0, 0, 0)
    return shifted
}

/** Midnight in the zone on day 1 of the civil month containing the instant. */
export function civilMonthStart(date: Date, timeZone: string, calendar: string): Date {
    const parts = getCivilCalendarParts(date, timeZone, calendar)
    let cursor = zonedDayStart(date.getTime(), timeZone)
    for (let step = 1; step < parts.day; step += 1) {
        cursor = addZonedDays(cursor, -1, timeZone)
    }
    return cursor
}

/** Days in the civil month containing the instant, found by stepping days. */
export function civilMonthLength(date: Date, timeZone: string, calendar: string): number {
    const start = civilMonthStart(date, timeZone, calendar)
    const startParts = getCivilCalendarParts(start, timeZone, calendar)
    let cursor = new TZDate(start.getTime(), timeZone)
    let days = 0
    for (let step = 0; step < 400; step += 1) {
        const parts = getCivilCalendarParts(cursor, timeZone, calendar)
        if (parts.year !== startParts.year || parts.month !== startParts.month) break
        days += 1
        cursor = addZonedDays(cursor, 1, timeZone)
    }
    if (days === 0) throw new Error('Civil month length could not be found')
    return days
}

function nextCivilMonthStart(monthStart: Date, timeZone: string, calendar: string): TZDate {
    const startParts = getCivilCalendarParts(monthStart, timeZone, calendar)
    let cursor = new TZDate(monthStart.getTime(), timeZone)
    for (let step = 0; step < 400; step += 1) {
        cursor = addZonedDays(cursor, 1, timeZone)
        const parts = getCivilCalendarParts(cursor, timeZone, calendar)
        if (parts.year !== startParts.year || parts.month !== startParts.month) return cursor
    }
    throw new Error('Next civil month could not be found')
}

function previousCivilMonthStart(monthStart: Date, timeZone: string, calendar: string): Date {
    return civilMonthStart(
        addZonedDays(new TZDate(monthStart.getTime(), timeZone), -1, timeZone),
        timeZone,
        calendar
    )
}

/**
 * The instant stepped by whole civil months, keeping its day of month and
 * wall-clock time in the zone. A month-end anchor sticks to the target
 * month's end, so stepping forth and back restores the starting day.
 */
export function addCivilMonths(
    date: Date,
    offset: number,
    timeZone: string,
    calendar: string
): Date {
    const zoned = new TZDate(date.getTime(), timeZone)
    if (offset === 0) return zoned
    const parts = getCivilCalendarParts(zoned, timeZone, calendar)
    const start = civilMonthStart(zoned, timeZone, calendar)
    const sourceLength = civilMonthLength(start, timeZone, calendar)
    let targetStart = start
    if (offset > 0) {
        for (let step = 0; step < offset; step += 1) {
            targetStart = nextCivilMonthStart(targetStart, timeZone, calendar)
        }
    } else {
        for (let step = 0; step < -offset; step += 1) {
            targetStart = previousCivilMonthStart(targetStart, timeZone, calendar)
        }
    }
    const targetLength = civilMonthLength(targetStart, timeZone, calendar)
    const targetDay = parts.day >= sourceLength ? targetLength : Math.min(parts.day, targetLength)
    const result = addZonedDays(
        new TZDate(targetStart.getTime(), timeZone),
        targetDay - 1,
        timeZone
    )
    result.setHours(
        zoned.getHours(),
        zoned.getMinutes(),
        zoned.getSeconds(),
        zoned.getMilliseconds()
    )
    return result
}

/** Noon in the zone on day 1 of one civil year-month, reached by stepping months from an anchor. */
export function civilMonthCursor(
    year: number,
    month: number,
    anchor: Date,
    timeZone: string,
    calendar: string
): Date {
    const anchorStart = civilMonthStart(anchor, timeZone, calendar)
    const anchorParts = getCivilCalendarParts(anchorStart, timeZone, calendar)
    const offset = (year - anchorParts.year) * 12 + (month - anchorParts.month)
    let start = anchorStart
    if (offset > 0) {
        for (let step = 0; step < offset; step += 1) {
            start = nextCivilMonthStart(start, timeZone, calendar)
        }
    } else {
        for (let step = 0; step < -offset; step += 1) {
            start = previousCivilMonthStart(start, timeZone, calendar)
        }
    }
    const cursor = new TZDate(start.getTime(), timeZone)
    cursor.setHours(12, 0, 0, 0)
    return cursor
}

/** A civil-calendar date label in one explicit calendar system, with the locale's pinned digits. */
export function formatCivilCalendarDate(
    date: Date,
    timeZone: string,
    locale: string,
    calendar: string,
    options: Intl.DateTimeFormatOptions = {}
): string {
    const key = `${locale}:${timeZone}:${calendar}:${JSON.stringify(options)}`
    let formatter = civilDateFormatters.get(key)
    if (formatter === undefined) {
        formatter = createDateTimeFormatter(locale, { ...options, calendar, timeZone })
        civilDateFormatters.set(key, formatter)
    }
    return formatter.format(date)
}
