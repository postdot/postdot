const numberFormatters = new Map<string, Intl.NumberFormat>()
const instantFormatters = new Map<string, Intl.DateTimeFormat>()
const yearFormatters = new Map<string, Intl.DateTimeFormat>()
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
    return createNumberFormatter(locale, {
        maximumFractionDigits: 1,
        style: 'unit',
        unit: 'megabyte',
        unitDisplay: 'short',
    }).format(bytes / (1_024 * 1_024))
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

/** The zone the reader's machine is in: the frame every label is read against. */
export function browserTimeZone(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** Which parts of an instant a label prints. */
export type InstantParts = 'date' | 'date-time' | 'time'

/** Localized words that name a zone after a comma, given its place part and locale. */
export type ZoneName = (place: string, locale: string) => string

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
    return listSeparator(locale) + zoneName(zonePlace(timeZone), locale)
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
