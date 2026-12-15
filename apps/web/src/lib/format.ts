const numberFormatters = new Map<string, Intl.NumberFormat>()
const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const dateOnlyFormatters = new Map<string, Intl.DateTimeFormat>()
const timeFormatters = new Map<string, Intl.DateTimeFormat>()
const yearFormatters = new Map<string, Intl.DateTimeFormat>()

export function formatNumber(value: number, locale: string, options?: Intl.NumberFormatOptions) {
    if (options !== undefined) return new Intl.NumberFormat(locale, options).format(value)

    const cached = numberFormatters.get(locale)
    if (cached !== undefined) return cached.format(value)
    const formatter = new Intl.NumberFormat(locale)
    numberFormatters.set(locale, formatter)
    return formatter.format(value)
}

export function formatBytes(bytes: number, locale: string) {
    if (bytes < 1_024) {
        return new Intl.NumberFormat(locale, {
            style: 'unit',
            unit: 'byte',
            unitDisplay: 'narrow',
        }).format(bytes)
    }
    if (bytes < 1_024 * 1_024) {
        return new Intl.NumberFormat(locale, {
            maximumFractionDigits: 0,
            style: 'unit',
            unit: 'kilobyte',
            unitDisplay: 'short',
        }).format(bytes / 1_024)
    }
    return new Intl.NumberFormat(locale, {
        maximumFractionDigits: 1,
        style: 'unit',
        unit: 'megabyte',
        unitDisplay: 'short',
    }).format(bytes / (1_024 * 1_024))
}

/** True when people in this locale read clock times on a 12-hour dial. */
export function usesTwelveHourClock(locale: string): boolean {
    const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle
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
 * clock. It never names the zone: publishing surfaces that must label a project
 * time use `formatProjectDateTime`, which only appends the zone to this label, so
 * a stand-in zone such as UTC can never leak into the label as the project's zone.
 */
export function formatDateTime(timestamp: number, timeZone: string, locale: string) {
    const short = impliesCurrentYear(timestamp, timeZone)
    const key = `${locale}:${timeZone}:${short ? 'short' : 'full'}`
    const cached = dateFormatters.get(key)
    if (cached !== undefined) return cached.format(new Date(timestamp))

    const formatter = new Intl.DateTimeFormat(
        locale,
        short
            ? {
                  day: 'numeric',
                  hour: clockHourStyle(locale),
                  minute: '2-digit',
                  month: 'short',
                  timeZone,
              }
            : { dateStyle: 'medium', timeStyle: 'short', timeZone }
    )
    dateFormatters.set(key, formatter)
    return formatter.format(new Date(timestamp))
}

export function formatDate(timestamp: number, timeZone: string, locale: string) {
    const short = impliesCurrentYear(timestamp, timeZone)
    const key = `${locale}:${timeZone}:${short ? 'short' : 'full'}`
    const cached = dateOnlyFormatters.get(key)
    if (cached !== undefined) return cached.format(new Date(timestamp))

    const formatter = new Intl.DateTimeFormat(
        locale,
        short ? { day: 'numeric', month: 'short', timeZone } : { dateStyle: 'medium', timeZone }
    )
    dateOnlyFormatters.set(key, formatter)
    return formatter.format(new Date(timestamp))
}

export function formatTime(timestamp: number, timeZone: string, locale: string) {
    const key = `${locale}:${timeZone}`
    const cached = timeFormatters.get(key)
    if (cached !== undefined) return cached.format(new Date(timestamp))

    const formatter = new Intl.DateTimeFormat(locale, {
        hour: clockHourStyle(locale),
        minute: '2-digit',
        timeZone,
    })
    timeFormatters.set(key, formatter)
    return formatter.format(new Date(timestamp))
}

export function formatDayLabel(date: Date, locale: string) {
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
        weekday: 'long',
    }).format(date)
}
