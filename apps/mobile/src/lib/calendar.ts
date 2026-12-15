import { deviceTimeZone, isValidTimeZone, parseDateTimeLocal } from './date-time'
import type { MonthCell } from './queue'

/**
 * Pure date arithmetic for the calendar week strip and month grid. Days
 * travel as `YYYY-MM-DD` keys in the project zone, mirroring `groupByDay`
 * keys, so a strip cell, a grid cell and a publication group always agree
 * on which day an instant belongs to.
 */

export interface DayParts {
    readonly year: number
    /** 1 to 12. */
    readonly month: number
    readonly day: number
}

function pad(part: number): string {
    return String(part).padStart(2, '0')
}

export function dayKeyFromParts(parts: DayParts): string {
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

/** Parse a `YYYY-MM-DD` day key, or null when the parts are not a real day. */
export function parseDayKey(key: string): DayParts | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
    if (match === null) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const probe = new Date(Date.UTC(year, month - 1, day))
    if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
    ) {
        return null
    }
    return { year, month, day }
}

function cellFromCivil(parts: DayParts, timeZone: string, inMonth: boolean): MonthCell {
    const key = dayKeyFromParts(parts)
    const parsed = parseDateTimeLocal(`${key}T12:00`, timeZone)
    return {
        timestamp:
            typeof parsed === 'number'
                ? parsed
                : Date.UTC(parts.year, parts.month - 1, parts.day, 12),
        day: parts.day,
        inMonth,
        key,
    }
}

function resolveTimeZone(timeZone?: string): string {
    return timeZone !== undefined && isValidTimeZone(timeZone) ? timeZone : deviceTimeZone()
}

/**
 * The seven days of the Monday-first week containing `anchorKey`, in order.
 * A key that does not parse yields an empty strip so callers can fall back
 * to today instead of rendering a wrong week.
 */
export function buildWeekStrip(anchorKey: string, timeZone?: string): readonly MonthCell[] {
    const anchor = parseDayKey(anchorKey)
    if (anchor === null) return []
    const zone = resolveTimeZone(timeZone)
    const weekday = new Date(Date.UTC(anchor.year, anchor.month - 1, anchor.day)).getUTCDay()
    const mondayOffset = (weekday + 6) % 7
    const cells: MonthCell[] = []
    for (let index = 0; index < 7; index += 1) {
        const civil = new Date(
            Date.UTC(anchor.year, anchor.month - 1, anchor.day - mondayOffset + index)
        )
        cells.push(
            cellFromCivil(
                {
                    year: civil.getUTCFullYear(),
                    month: civil.getUTCMonth() + 1,
                    day: civil.getUTCDate(),
                },
                zone,
                true
            )
        )
    }
    return cells
}

/** Shift a day key by whole days. An invalid key comes back unchanged. */
export function shiftDayKey(key: string, days: number): string {
    const parts = parseDayKey(key)
    if (parts === null) return key
    const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days))
    return dayKeyFromParts({
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
    })
}

/**
 * Shift a day key by whole months, clamping the day to the target month so
 * 31 January lands on the last day of a shorter month instead of spilling
 * into the one after. An invalid key comes back unchanged.
 */
export function shiftMonthKey(key: string, months: number): string {
    const parts = parseDayKey(key)
    if (parts === null) return key
    const shifted = new Date(Date.UTC(parts.year, parts.month - 1 + months, 1))
    const year = shifted.getUTCFullYear()
    const month = shifted.getUTCMonth() + 1
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return dayKeyFromParts({ year, month, day: Math.min(parts.day, lastDay) })
}

/** The activity dot count for one day, capped so a busy day stays compact. */
export function dayDotCount(count: number, maxDots = 3): number {
    if (!Number.isFinite(count) || count <= 0) return 0
    return Math.min(Math.floor(count), maxDots)
}

/**
 * Dot counts keyed by day key for the visible cells, from the same day
 * groups the agenda renders. Days without scheduled work are absent.
 */
export function dotCountsForCells<T>(
    cells: readonly MonthCell[],
    byDay: ReadonlyMap<string, readonly T[]>,
    maxDots = 3
): ReadonlyMap<string, number> {
    const counts = new Map<string, number>()
    for (const cell of cells) {
        const dots = dayDotCount(byDay.get(cell.key)?.length ?? 0, maxDots)
        if (dots > 0) counts.set(cell.key, dots)
    }
    return counts
}
