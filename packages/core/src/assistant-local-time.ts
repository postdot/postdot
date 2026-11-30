/**
 * Times as people and models write them: `2026-11-25 10:00` in the project's time zone. The
 * API speaks epoch milliseconds; these helpers translate both ways, including across daylight
 * saving changes.
 */

const pattern = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/

interface Parts {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()
function formatter(timeZone: string): Intl.DateTimeFormat {
    let cached = formatters.get(timeZone)
    if (cached === undefined) {
        cached = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        })
        formatters.set(timeZone, cached)
    }
    return cached
}

function zonedParts(timestamp: number, timeZone: string): Parts {
    const values = Object.fromEntries(
        formatter(timeZone)
            .formatToParts(timestamp)
            .map(part => [part.type, part.value])
    )
    return {
        year: Number(values.year),
        month: Number(values.month),
        day: Number(values.day),
        hour: Number(values.hour),
        minute: Number(values.minute),
    }
}

const asUtc = (parts: Parts) =>
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)

/** Formats a timestamp as `YYYY-MM-DD HH:MM` in the time zone. */
export function formatAssistantLocalTime(timestamp: number, timeZone: string): string {
    const parts = zonedParts(timestamp, timeZone)
    const two = (value: number) => String(value).padStart(2, '0')
    return `${parts.year}-${two(parts.month)}-${two(parts.day)} ${two(parts.hour)}:${two(parts.minute)}`
}

/**
 * Reads `YYYY-MM-DD HH:MM` (or with a `T`) as a time in the zone. A time skipped by a
 * daylight saving change moves forward to the first valid minute; a repeated one takes the
 * first occurrence. Returns null for anything else.
 */
export function parseAssistantLocalTime(text: string, timeZone: string): number | null {
    const match = pattern.exec(text.trim())
    if (match === null) return null
    const parts: Parts = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5]),
    }
    const wanted = asUtc(parts)
    const check = new Date(wanted)
    if (
        parts.month < 1 ||
        parts.month > 12 ||
        parts.hour > 23 ||
        parts.minute > 59 ||
        check.getUTCDate() !== parts.day
    )
        return null
    // The zone's offsets a day before and after; one of them applies at the wanted time.
    const day = 24 * 60 * 60 * 1000
    const offsetAt = (instant: number) => asUtc(zonedParts(instant, timeZone)) - instant
    const candidates = [wanted - offsetAt(wanted - day), wanted - offsetAt(wanted + day)]
        .filter(instant => asUtc(zonedParts(instant, timeZone)) === wanted)
        .toSorted((left, right) => left - right)
    // In a skipped hour no candidate matches: the earlier offset lands just after the gap.
    return candidates[0] ?? wanted - offsetAt(wanted - day)
}
