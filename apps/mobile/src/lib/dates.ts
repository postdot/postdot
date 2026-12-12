import {
    deviceTimeZone,
    parseDateTimeLocal,
    toDateTimeLocal,
    type DateTimeLocalResult,
} from './date-time'
import type { MessageKey, MobileLocale } from './i18n'

const tags: Record<MobileLocale, string> = {
    en: 'en',
    fr: 'fr-FR',
    de: 'de-DE',
    es: 'es-ES',
    it: 'it-IT',
}

export function localeTag(locale: MobileLocale): string {
    return tags[locale]
}

export function formatDateTime(locale: MobileLocale, timestamp: number, timeZone?: string): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: timeZone ?? deviceTimeZone(),
    }).format(new Date(timestamp))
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

/**
 * ` · Europe/Paris` when the project zone offset at that instant differs
 * from the device zone, else empty. Compared by offset, not by name, so two
 * names for one offset stay unlabelled (mirrors the web PUB-05 rule).
 */
export function projectZoneSuffix(
    timestamp: number,
    projectTimeZone: string,
    viewerTimeZone: string = deviceTimeZone()
): string {
    if (projectTimeZone === viewerTimeZone) return ''
    return zoneOffsetAt(timestamp, projectTimeZone) !== zoneOffsetAt(timestamp, viewerTimeZone)
        ? ` · ${projectTimeZone}`
        : ''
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
        projectZoneSuffix(timestamp, projectTimeZone, viewerTimeZone)
    )
}

export function formatDay(locale: MobileLocale, timestamp: number, timeZone?: string): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: timeZone ?? deviceTimeZone(),
    }).format(new Date(timestamp))
}

export function formatMonth(locale: MobileLocale, year: number, month: number): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        month: 'long',
        year: 'numeric',
    }).format(new Date(year, month, 1))
}

export function weekdayLabels(locale: MobileLocale, timeZone?: string): readonly string[] {
    const zone = timeZone ?? deviceTimeZone()
    const mondayNoon = parseDateTimeLocal('2026-12-07T12:00', zone)
    const base = typeof mondayNoon === 'number' ? mondayNoon : Date.UTC(2026, 11, 7, 12)
    const labels: string[] = []
    for (let index = 0; index < 7; index += 1) {
        labels.push(
            new Intl.DateTimeFormat(localeTag(locale), { weekday: 'short', timeZone: zone }).format(
                new Date(base + index * 86_400_000)
            )
        )
    }
    return labels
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
