import {
    deviceTimeZone,
    getZonedDateTimeParts,
    parseDateTimeLocal,
    toDateTimeLocal,
    type DateTimeLocalResult,
} from './date-time'
import { translate, type MessageKey, type MobileLocale } from './i18n'

const tags: Record<MobileLocale, string> = {
    en: 'en',
    fr: 'fr-FR',
    de: 'de-DE',
    es: 'es-ES',
    it: 'it-IT',
    pt: 'pt-BR',
    'pt-pt': 'pt-PT',
    nl: 'nl-NL',
    pl: 'pl-PL',
    ja: 'ja-JP',
    zh: 'zh-CN',
    ko: 'ko-KR',
    id: 'id-ID',
    ru: 'ru-RU',
    tr: 'tr-TR',
    vi: 'vi-VN',
    th: 'th-TH',
    hi: 'hi-IN',
    ar: 'ar',
    fa: 'fa-IR',
    ur: 'ur-PK',
}

export function localeTag(locale: MobileLocale): string {
    return tags[locale]
}

/**
 * The one numbering system a locale uses everywhere (ADR-103 §7), pinned
 * exactly as Studio pins it: Arabic in Arabic-Indic digits, Persian in
 * extended Arabic-Indic, every other locale in Latin digits. A bare `ar`
 * tag resolves to Latin digits on some engines, which left Arabic counts
 * Latin while Persian counts were localized; pinning the system makes the
 * choice once instead of per engine.
 */
const pinnedNumberingSystems: Partial<Record<MobileLocale, string>> = {
    ar: 'arab',
    fa: 'arabext',
    ur: 'latn',
}

export function numberingSystemForLocale(locale: MobileLocale): string {
    return pinnedNumberingSystems[locale] ?? 'latn'
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>()
const recurrenceDateTimeFormatters = new Map<string, Intl.DateTimeFormat>()
const zoneTimeFormatters = new Map<string, Intl.DateTimeFormat>()

function cachedFormatter(
    cache: Map<string, Intl.DateTimeFormat>,
    key: string,
    create: () => Intl.DateTimeFormat
): Intl.DateTimeFormat {
    let formatter = cache.get(key)
    if (formatter === undefined) {
        formatter = create()
        cache.set(key, formatter)
    }
    return formatter
}

export function formatDateTime(locale: MobileLocale, timestamp: number, timeZone?: string): string {
    const zone = timeZone ?? deviceTimeZone()
    return cachedFormatter(
        dateTimeFormatters,
        `${localeTag(locale)}|${zone}`,
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                timeZone: zone,
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(timestamp))
}

/** A recurrence preview instant with weekday, date and clock time in the locale's digits. */
export function formatRecurrenceDateTime(
    locale: MobileLocale,
    timestamp: number,
    timeZone: string
): string {
    return cachedFormatter(
        recurrenceDateTimeFormatters,
        `${localeTag(locale)}|${timeZone}`,
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                timeZone,
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(timestamp))
}

/** The short local clock time in a given time zone, in the locale's digits. */
export function formatZoneTime(locale: MobileLocale, timestamp: number, timeZone: string): string {
    return cachedFormatter(
        zoneTimeFormatters,
        `${localeTag(locale)}|${timeZone}`,
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                timeStyle: 'short',
                timeZone,
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(timestamp))
}

const numberFormatters = new Map<string, Intl.NumberFormat>()

/** A count or day number in the locale's own digits (Persian digits for fa). */
export function formatLocaleNumber(locale: MobileLocale, value: number): string {
    const tag = localeTag(locale)
    let formatter = numberFormatters.get(tag)
    if (formatter === undefined) {
        formatter = new Intl.NumberFormat(tag, {
            numberingSystem: numberingSystemForLocale(locale),
        })
        numberFormatters.set(tag, formatter)
    }
    return formatter.format(value)
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>()

function zoneOffsetAt(timestamp: number, timeZone: string): string {
    let formatter = offsetFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
        offsetFormatters.set(timeZone, formatter)
    }
    return (
        formatter.formatToParts(new Date(timestamp)).find(part => part.type === 'timeZoneName')
            ?.value ?? timeZone
    )
}

/** The place part of an IANA zone name: `Europe/Paris` → `Paris`, `UTC` → `UTC`. */
function cityFromTimeZone(timeZone: string): string {
    const last = timeZone.split('/').pop() ?? timeZone
    return last.replaceAll('_', ' ')
}

/**
 * Whether the place part is an abbreviation or an offset (`UTC`, `GMT+3`), which
 * some grammars join without the preposition a city needs. Mirrors
 * `isZoneAbbreviation` in `apps/web/src/lib/format.ts`.
 */
function isZoneAbbreviation(place: string): boolean {
    return /^[A-Z0-9+-]+$/.test(place) && /[A-Z]/.test(place)
}

/**
 * `, Paris time` (localized pattern) when the project zone offset at that
 * instant differs from the device zone, else empty. Compared by offset, not
 * by name, so two names for one offset stay unlabelled (mirrors the web
 * PUB-05 rule).
 */
export function projectZoneSuffix(
    locale: MobileLocale,
    timestamp: number,
    projectTimeZone: string,
    viewerTimeZone: string = deviceTimeZone()
): string {
    if (projectTimeZone === viewerTimeZone) return ''
    // Arabic-script locales join with their own comma, not a Latin one.
    const separator = locale === 'ar' || locale === 'fa' || locale === 'ur' ? '، ' : ', '
    if (zoneOffsetAt(timestamp, projectTimeZone) === zoneOffsetAt(timestamp, viewerTimeZone)) {
        return ''
    }
    const place = cityFromTimeZone(projectTimeZone)
    const abbreviation = isZoneAbbreviation(place)
    const pattern = translate(
        locale,
        abbreviation ? 'zone_time_label_abbreviation' : 'zone_time_label'
    )
    return `${separator}${pattern.replace(abbreviation ? '{zone}' : '{city}', place)}`
}

/** A scheduled time in the project zone, carrying its zone label when the offset differs. */
export function formatScheduledDateTime(
    locale: MobileLocale,
    timestamp: number,
    projectTimeZone: string,
    viewerTimeZone?: string
): string {
    return (
        formatDateTime(locale, timestamp, projectTimeZone) +
        projectZoneSuffix(locale, timestamp, projectTimeZone, viewerTimeZone)
    )
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>()
const dayFormatters = new Map<string, Intl.DateTimeFormat>()
const monthFormatters = new Map<string, Intl.DateTimeFormat>()
const weekdayFormatters = new Map<string, Intl.DateTimeFormat>()
const weekdayLabelCache = new Map<string, readonly string[]>()

/** The time of day only, for a row whose day heading already carries the date. */
export function formatTimeOnly(locale: MobileLocale, timestamp: number, timeZone?: string): string {
    const zone = timeZone ?? deviceTimeZone()
    return cachedFormatter(
        timeFormatters,
        `${localeTag(locale)}|${zone}`,
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: zone,
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(timestamp))
}

export function formatDay(locale: MobileLocale, timestamp: number, timeZone?: string): string {
    const zone = timeZone ?? deviceTimeZone()
    return cachedFormatter(
        dayFormatters,
        `${localeTag(locale)}|${zone}`,
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                timeZone: zone,
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(timestamp))
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>()

/** A day with its year, for what may be long past or far ahead. */
export function formatDate(locale: MobileLocale, timestamp: number): string {
    return cachedFormatter(
        dateFormatters,
        localeTag(locale),
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(timestamp))
}

export function formatMonth(locale: MobileLocale, year: number, month: number): string {
    return cachedFormatter(
        monthFormatters,
        localeTag(locale),
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                month: 'long',
                year: 'numeric',
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(year, month, 1))
}

export function weekdayLabels(locale: MobileLocale, timeZone?: string): readonly string[] {
    const zone = timeZone ?? deviceTimeZone()
    const cacheKey = `${localeTag(locale)}|${zone}`
    const cached = weekdayLabelCache.get(cacheKey)
    if (cached !== undefined) return cached
    const formatter = cachedFormatter(
        weekdayFormatters,
        cacheKey,
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                weekday: 'short',
                timeZone: zone,
                numberingSystem: numberingSystemForLocale(locale),
            })
    )
    const mondayNoon = parseDateTimeLocal('2026-12-07T12:00', zone)
    const base = typeof mondayNoon === 'number' ? mondayNoon : Date.UTC(2026, 11, 7, 12)
    const labels: string[] = []
    for (let index = 0; index < 7; index += 1) {
        labels.push(formatter.format(new Date(base + index * 86_400_000)))
    }
    weekdayLabelCache.set(cacheKey, labels)
    return labels
}

const longWeekdayFormatters = new Map<string, Intl.DateTimeFormat>()
const clockHourFormatters = new Map<string, Intl.DateTimeFormat>()
/** A Sunday, which the server counts as day 0. */
const SUNDAY = Date.UTC(2024, 0, 7)

/** The full name of a day of the week, Sunday being 0. */
export function formatWeekday(locale: MobileLocale, weekday: number): string {
    return cachedFormatter(
        longWeekdayFormatters,
        localeTag(locale),
        () => new Intl.DateTimeFormat(localeTag(locale), { weekday: 'long', timeZone: 'UTC' })
    ).format(new Date(SUNDAY + weekday * 86_400_000))
}

/** An hour of the day as the language reads a clock: `09:00` or `9:00 AM`. */
export function formatHour(locale: MobileLocale, hour: number): string {
    return cachedFormatter(
        clockHourFormatters,
        localeTag(locale),
        () =>
            new Intl.DateTimeFormat(localeTag(locale), {
                hour: 'numeric',
                minute: '2-digit',
                timeZone: 'UTC',
                numberingSystem: numberingSystemForLocale(locale),
            })
    ).format(new Date(SUNDAY + hour * 3_600_000))
}

/** Parse a `YYYY-MM-DD HH:mm` (or with a T separator) value in the project zone. */
export function parseDateTimeInput(value: string, timeZone: string): DateTimeLocalResult {
    const normalized = value.trim().replace(' ', 'T')
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) return 'invalid'
    return parseDateTimeLocal(normalized, timeZone)
}

/** Map a parse result code to its localized message key. */
export function scheduleErrorKey(result: unknown): MessageKey {
    switch (result) {
        case 'nonexistent':
            return 'schedule_error_nonexistent'
        case 'ambiguous':
            return 'schedule_error_ambiguous'
        case 'past':
            return 'schedule_error_past'
        default:
            return 'schedule_error_invalid'
    }
}

export function toDateTimeInputValue(timestamp: number, timeZone?: string): string {
    return toDateTimeLocal(timestamp, timeZone ?? deviceTimeZone()).replace('T', ' ')
}

/** The wall-clock parts of an instant in the given zone, for seeding a picker. */
export function civilFromTimestamp(timestamp: number, timeZone: string): CivilDateTime {
    const parts = getZonedDateTimeParts(timestamp, timeZone)
    return {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: parts.hour,
        minute: parts.minute,
    }
}

/** Wall-clock parts with no zone of their own; the project zone gives them meaning. */
export interface CivilDateTime {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
}

function padPart(part: number): string {
    return String(part).padStart(2, '0')
}

/** Resolve wall-clock parts in the project zone, keeping DST errors distinct. */
export function timestampFromCivil(
    civil: CivilDateTime,
    projectTimeZone: string
): DateTimeLocalResult {
    return parseDateTimeInput(
        `${civil.year}-${padPart(civil.month)}-${padPart(civil.day)} ${padPart(civil.hour)}:${padPart(civil.minute)}`,
        projectTimeZone
    )
}

/**
 * Seed for the native picker: the wall-clock parts anchored in UTC. A
 * device-local date inside a device DST gap would be normalized by the
 * platform and silently change the value; a UTC anchor never gaps, and
 * reading it back with UTC parts returns the same wall-clock value.
 */
export function pickerDateFromCivil(civil: CivilDateTime): Date {
    return new Date(Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute))
}

/** Wall-clock parts of a picker date, read in UTC to match `pickerDateFromCivil`. */
export function civilFromPickerDate(date: Date): CivilDateTime {
    return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour: date.getUTCHours(),
        minute: date.getUTCMinutes(),
    }
}

/**
 * The web picker's text fields as wall-clock parts. An empty or unreadable
 * field keeps the current part instead of becoming zero or NaN.
 */
export function civilFromWebInput(
    dateValue: string,
    timeValue: string,
    fallback: CivilDateTime
): CivilDateTime {
    const part = (value: string | undefined, current: number): number => {
        if (value === undefined || value.trim() === '') return current
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : current
    }
    const [year, month, day] = dateValue.trim().split('-')
    const [hour, minute] = timeValue.trim().split(':')
    return {
        year: part(year, fallback.year),
        month: part(month, fallback.month),
        day: part(day, fallback.day),
        hour: part(hour, fallback.hour),
        minute: part(minute, fallback.minute),
    }
}

function formattedCivil(
    locale: MobileLocale,
    civil: CivilDateTime,
    projectTimeZone: string,
    viewerTimeZone?: string
): { readonly dateLabel: string; readonly timeLabel: string } {
    const parsed = timestampFromCivil(civil, projectTimeZone)
    // A wall-clock time that does not exist or happens twice in the project
    // zone still has one exact label: its own parts, shown in UTC.
    const timestamp = typeof parsed === 'number' ? parsed : pickerDateFromCivil(civil).getTime()
    const zone = typeof parsed === 'number' ? projectTimeZone : 'UTC'
    const base = new Intl.DateTimeFormat(localeTag(locale), {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: zone,
        numberingSystem: numberingSystemForLocale(locale),
    }).format(new Date(timestamp))
    const time = new Intl.DateTimeFormat(localeTag(locale), {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: zone,
        numberingSystem: numberingSystemForLocale(locale),
    }).format(new Date(timestamp))
    return {
        dateLabel: base,
        timeLabel: time + projectZoneSuffix(locale, timestamp, projectTimeZone, viewerTimeZone),
    }
}

/** The picker date value for wall-clock parts, in the project zone. */
export function formatCivilDate(
    locale: MobileLocale,
    civil: CivilDateTime,
    projectTimeZone: string,
    viewerTimeZone?: string
): string {
    return formattedCivil(locale, civil, projectTimeZone, viewerTimeZone).dateLabel
}

/** The picker time value for wall-clock parts, with the project zone suffix when offsets differ. */
export function formatCivilTime(
    locale: MobileLocale,
    civil: CivilDateTime,
    projectTimeZone: string,
    viewerTimeZone?: string
): string {
    return formattedCivil(locale, civil, projectTimeZone, viewerTimeZone).timeLabel
}
