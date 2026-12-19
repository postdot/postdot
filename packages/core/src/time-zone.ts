import { DomainInvariantError } from './invariants'

export const defaultProjectTimeZone = 'UTC'

export type ProjectTimeZone = string

const ianaTimeZonePattern = /^(?:UTC|[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)+)$/

export function isValidProjectTimeZone(value: string): value is ProjectTimeZone {
    if (value.trim() !== value || !ianaTimeZonePattern.test(value)) return false

    try {
        return Intl.supportedValuesOf('timeZone').includes(value)
    } catch {
        try {
            new Intl.DateTimeFormat('en-US', { timeZone: value }).format()
            return true
        } catch {
            return false
        }
    }
}

export function requireProjectTimeZone(
    value: string | undefined,
    field = 'timeZone'
): ProjectTimeZone {
    const normalized = value === undefined ? defaultProjectTimeZone : value.trim()
    if (!isValidProjectTimeZone(normalized)) {
        throw new DomainInvariantError(
            'invalid_input',
            `${field} must be a valid IANA time zone identifier`
        )
    }

    return normalized
}

const dayKeyFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * The civil day a moment belongs to, as `YYYY-MM-DD` in the given IANA time zone.
 *
 * Analytics buckets, weekly closes and calendar groups all need this same key, and the
 * project's zone decides which day a publication counts in. Reading it with `en-CA`
 * yields an ISO-shaped date without composing parts, and the formatter cache keeps a
 * per-publication read from building one formatter per row.
 */
export function zonedDayKey(instant: number, timeZone: string): string {
    let formatter = dayKeyFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        })
        dayKeyFormatters.set(timeZone, formatter)
    }
    return formatter.format(instant)
}
