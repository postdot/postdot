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
