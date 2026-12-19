/**
 * Evergreen repetition cadences and the pure date math behind them.
 *
 * A cadence is either an interval measured from the chain anchor (the
 * previous publish, or a pinned anchor after an occurrence-only move) or a
 * weekly slot: one weekday at one wall-clock time in the project time zone,
 * so "every Monday 09:00" stays Monday 09:00 across daylight saving changes.
 */

export type PublicationRecurrenceCadence =
    | { readonly kind: 'interval'; readonly intervalDays: number }
    | { readonly kind: 'weekday'; readonly weekday: number; readonly time: string }

export const recurrenceDayMs = 86_400_000

export interface NextRecurrenceInstantsInput {
    readonly cadence: PublicationRecurrenceCadence
    /** The instant the interval cadence counts from; weekday slots ignore it. */
    readonly anchorAt: number
    /** Occurrences are strictly after this instant. */
    readonly afterAt: number
    readonly timeZone: string
    readonly count: number
    /** Successors already spawned before the current occurrence. */
    readonly runCount: number
    readonly maxRuns: number | null
    readonly endsAt: number | null
}

/**
 * The next cadence instants after `afterAt`, capped by both stop rules: the
 * chain never exceeds `maxRuns` total occurrences (the current one counts),
 * and no occurrence lands after `endsAt`.
 */
export function nextRecurrenceInstants(input: NextRecurrenceInstantsInput): number[] {
    const remaining =
        input.maxRuns === null
            ? Number.POSITIVE_INFINITY
            : Math.max(0, input.maxRuns - input.runCount - 1)
    const wanted = Math.min(input.count, remaining)
    if (wanted <= 0) return []
    const found: number[] = []
    if (input.cadence.kind === 'interval') {
        const step = input.cadence.intervalDays * recurrenceDayMs
        let index =
            input.afterAt < input.anchorAt
                ? 1
                : Math.floor((input.afterAt - input.anchorAt) / step) + 1
        if (index < 1) index = 1
        while (found.length < wanted) {
            const candidate = input.anchorAt + index * step
            if (input.endsAt !== null && candidate > input.endsAt) break
            found.push(candidate)
            index += 1
        }
        return found
    }
    const { hour, minute } = parseRecurrenceTime(input.cadence.time)
    let cursor = input.afterAt
    while (found.length < wanted) {
        const candidate = nextWeekdayInstant(
            cursor,
            input.cadence.weekday,
            hour,
            minute,
            input.timeZone
        )
        if (input.endsAt !== null && candidate > input.endsAt) break
        found.push(candidate)
        cursor = candidate
    }
    return found
}

/** The first instant strictly after `afterAt` falling on `weekday` at `hour:minute` in `timeZone`. */
export function nextWeekdayInstant(
    afterAt: number,
    weekday: number,
    hour: number,
    minute: number,
    timeZone: string
): number {
    const local = zonedParts(afterAt, timeZone)
    for (let offset = 0; offset <= 7; offset += 1) {
        const date = addCivilDays(local.year, local.month, local.day, offset)
        if (civilWeekday(date.year, date.month, date.day) !== weekday) continue
        const candidate = zonedTimeToUtc(date.year, date.month, date.day, hour, minute, timeZone)
        if (candidate > afterAt) return candidate
    }
    // One week ahead always contains the weekday; unreachable in practice.
    const date = addCivilDays(local.year, local.month, local.day, 7)
    return zonedTimeToUtc(date.year, date.month, date.day, hour, minute, timeZone)
}

/** The UTC instant of a wall-clock time in `timeZone`, using compatible DST disambiguation. */
export function zonedTimeToUtc(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    timeZone: string
): number {
    const guess = Date.UTC(year, month - 1, day, hour, minute)
    const before = timeZoneOffsetMs(guess - recurrenceDayMs, timeZone)
    const after = timeZoneOffsetMs(guess + recurrenceDayMs, timeZone)
    const candidate = guess - before
    // Prefer the pre-transition offset on overlaps. In a gap neither
    // offset matches, and the same choice advances by the gap duration.
    if (before === after || timeZoneOffsetMs(candidate, timeZone) === before) return candidate
    const alternate = guess - after
    return timeZoneOffsetMs(alternate, timeZone) === after ? alternate : candidate
}

export function parseRecurrenceTime(time: string): { hour: number; minute: number } {
    const [hourText, minuteText] = time.split(':')
    return { hour: Number(hourText) % 24, minute: Number(minuteText) % 60 }
}

/**
 * Which text variant the next occurrence carries. Ordered rotation advances
 * one step from the variant the current occurrence used; shuffle picks any
 * other variant, so a repost never repeats the text just published. The
 * current occurrence counts as variant 0 when no index was recorded yet
 * (variant lists are written with the current text first).
 */
export function pickRecurrenceVariantIndex(input: {
    readonly variantCount: number
    readonly rotation: 'ordered' | 'shuffle'
    readonly lastVariantIndex: number | null
    readonly random?: () => number
}): number | null {
    const count = input.variantCount
    if (count <= 0) return null
    const last = input.lastVariantIndex ?? 0
    const base = ((last % count) + count) % count
    if (input.rotation === 'ordered') return (base + 1) % count
    if (count === 1) return 0
    const random = input.random ?? Math.random
    let candidate = base
    while (candidate === base) {
        candidate = Math.min(count - 1, Math.floor(random() * count))
    }
    return candidate
}

interface ZonedParts {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
    readonly second: number
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function zonedParts(instant: number, timeZone: string): ZonedParts {
    let formatter = partsFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        })
        partsFormatters.set(timeZone, formatter)
    }
    const values = new Map<string, number>()
    for (const part of formatter.formatToParts(instant)) {
        if (part.type !== 'literal') values.set(part.type, Number(part.value))
    }
    return {
        year: values.get('year') ?? 1970,
        month: values.get('month') ?? 1,
        day: values.get('day') ?? 1,
        hour: (values.get('hour') ?? 0) % 24,
        minute: values.get('minute') ?? 0,
        second: values.get('second') ?? 0,
    }
}

function timeZoneOffsetMs(instant: number, timeZone: string): number {
    const local = zonedParts(instant, timeZone)
    const asUtc = Date.UTC(
        local.year,
        local.month - 1,
        local.day,
        local.hour,
        local.minute,
        local.second
    )
    return asUtc - Math.floor(instant / 1000) * 1000
}

function addCivilDays(
    year: number,
    month: number,
    day: number,
    offset: number
): { year: number; month: number; day: number } {
    const shifted = new Date(Date.UTC(year, month - 1, day + offset))
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
    }
}

function civilWeekday(year: number, month: number, day: number): number {
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}
