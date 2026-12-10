import type { MobileLocale } from './i18n'

const tags: Record<MobileLocale, string> = {
    en: 'en',
    fr: 'fr-FR',
    de: 'de-DE',
    es: 'es-ES',
}

export function localeTag(locale: MobileLocale): string {
    return tags[locale]
}

export function formatDateTime(locale: MobileLocale, timestamp: number): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    }).format(new Date(timestamp))
}

export function formatDay(locale: MobileLocale, timestamp: number): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
    }).format(new Date(timestamp))
}

export function formatMonth(locale: MobileLocale, year: number, month: number): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        month: 'long',
        year: 'numeric',
    }).format(new Date(year, month, 1))
}

export function weekdayLabels(locale: MobileLocale): readonly string[] {
    const monday = new Date(2026, 11, 7)
    const labels: string[] = []
    for (let index = 0; index < 7; index += 1) {
        labels.push(
            new Intl.DateTimeFormat(localeTag(locale), { weekday: 'short' }).format(
                new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index)
            )
        )
    }
    return labels
}

/** Parse a local `YYYY-MM-DD HH:mm` (or with a T separator) value. */
export function parseLocalDateTimeInput(value: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim())
    if (match === null) return null
    const [, year, month, day, hour, minute] = match.map(Number)
    const date = new Date(year!, month! - 1, day!, hour!, minute!)
    if (
        date.getFullYear() !== year ||
        date.getMonth() !== month! - 1 ||
        date.getDate() !== day ||
        date.getHours() !== hour ||
        date.getMinutes() !== minute
    ) {
        return null
    }
    return date.getTime()
}

export function toDateTimeInputValue(timestamp: number): string {
    const date = new Date(timestamp)
    const pad = (part: number) => String(part).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
