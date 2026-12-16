// Relative on purpose: an e2e spec imports this module directly, outside
// the `@` alias the app otherwise uses for the generated runtime.
import { getLocale } from '../paraglide/runtime.js'

const numberFormatters = new Map<string, Intl.NumberFormat>()
const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const dateOnlyFormatters = new Map<string, Intl.DateTimeFormat>()
const timeFormatters = new Map<string, Intl.DateTimeFormat>()
const yearFormatters = new Map<string, Intl.DateTimeFormat>()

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

/**
 * Formats a number for interpolation into a catalog message, in the current
 * locale's pinned digits (ADR-103 §7), so a count inside a sentence reads in
 * the same numerals as every count and time outside it. The locale defaults
 * to the message's own locale; pass one only where the call site already
 * carries the locale the message is rendered in.
 */
export function formatMessageNumber(
    value: number,
    locale: string = getLocale(),
    options?: Intl.NumberFormatOptions
): string {
    return formatNumber(value, locale, options)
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

/**
 * One date and time format per locale (ADR-103 §7, SPEC-010 FMT-01): the current
 * year is implied and omitted, and the hour width comes from the locale's own
 * clock. Showing another year adds the year to the same shape; it never switches
 * to a styled preset, so tab, history and toast read one instant one way. It
 * never names the zone: publishing surfaces that must label a project time use
 * `formatProjectDateTime`, which only appends the zone to this label, so a
 * stand-in zone such as UTC can never leak into the label as the project's zone.
 */
export function formatDateTime(timestamp: number, timeZone: string, locale: string) {
    const short = impliesCurrentYear(timestamp, timeZone)
    const key = `${locale}:${timeZone}:${short ? 'short' : 'full'}`
    const cached = dateFormatters.get(key)
    if (cached !== undefined) return cached.format(new Date(timestamp))

    const formatter = createDateTimeFormatter(locale, {
        day: 'numeric',
        hour: clockHourStyle(locale),
        minute: '2-digit',
        month: 'short',
        timeZone,
        ...(short ? {} : { year: 'numeric' as const }),
    })
    dateFormatters.set(key, formatter)
    return formatter.format(new Date(timestamp))
}

export function formatDate(timestamp: number, timeZone: string, locale: string) {
    const short = impliesCurrentYear(timestamp, timeZone)
    const key = `${locale}:${timeZone}:${short ? 'short' : 'full'}`
    const cached = dateOnlyFormatters.get(key)
    if (cached !== undefined) return cached.format(new Date(timestamp))

    const formatter = createDateTimeFormatter(locale, {
        day: 'numeric',
        month: 'short',
        timeZone,
        ...(short ? {} : { year: 'numeric' as const }),
    })
    dateOnlyFormatters.set(key, formatter)
    return formatter.format(new Date(timestamp))
}

export function formatTime(timestamp: number, timeZone: string, locale: string) {
    const key = `${locale}:${timeZone}`
    const cached = timeFormatters.get(key)
    if (cached !== undefined) return cached.format(new Date(timestamp))

    const formatter = createDateTimeFormatter(locale, {
        hour: clockHourStyle(locale),
        minute: '2-digit',
        timeZone,
    })
    timeFormatters.set(key, formatter)
    return formatter.format(new Date(timestamp))
}

export function formatDayLabel(date: Date, locale: string) {
    return createDateTimeFormatter(locale, {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
        weekday: 'long',
    }).format(date)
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
