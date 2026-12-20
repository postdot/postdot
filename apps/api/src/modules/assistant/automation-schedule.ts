import type { AgenticAutomationSchedule } from '@postdot/db'

export type { AgenticAutomationSchedule }

/**
 * Weekday-and-time schedules for agentic automations (issue 573 step 2).
 *
 * A schedule says: on these weekdays (0 = Sunday), at this local time in
 * this IANA time zone, wake the automation. `nextAutomationRunAt` returns
 * the first instant strictly after a moment that matches, computed with
 * `Intl.DateTimeFormat` only — no dependency, no stored offset tables.
 *
 * Daylight-saving edges follow the wall clock: a local time skipped by a
 * spring-forward jump does not occur that day, so the run lands on the
 * next matching weekday; a fall-back repeated hour resolves to its first
 * occurrence. Eight days of candidates always contain a match because a
 * valid schedule names at least one weekday.
 */

export class AutomationScheduleError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'AutomationScheduleError'
    }
}

/** Whether `timeZone` is an IANA name this runtime can format with. */
export function isValidAutomationTimeZone(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone })
        return true
    } catch {
        return false
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validates an untrusted schedule value and returns the normalized record
 * (weekdays deduplicated and sorted). Throws `AutomationScheduleError`
 * with a plain message a person can act on.
 */
export function validateAutomationSchedule(value: unknown): AgenticAutomationSchedule {
    if (!isRecord(value)) throw new AutomationScheduleError('Choose when this automation runs.')
    const { daysOfWeek, hour, minute, timeZone } = value
    if (
        !Array.isArray(daysOfWeek) ||
        daysOfWeek.length === 0 ||
        daysOfWeek.some(
            day => typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6
        )
    )
        throw new AutomationScheduleError('Choose at least one day of the week.')
    if (
        typeof hour !== 'number' ||
        !Number.isInteger(hour) ||
        hour < 0 ||
        hour > 23 ||
        typeof minute !== 'number' ||
        !Number.isInteger(minute) ||
        minute < 0 ||
        minute > 59
    )
        throw new AutomationScheduleError('Choose a time of day.')
    if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 100)
        throw new AutomationScheduleError('Choose a time zone.')
    if (!isValidAutomationTimeZone(timeZone))
        throw new AutomationScheduleError('That time zone is not known. Choose another one.')
    return {
        daysOfWeek: [...new Set(daysOfWeek as number[])].sort((a, b) => a - b),
        hour,
        minute,
        timeZone,
    }
}

interface LocalParts {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
    readonly second: number
}

function localPartsAt(instant: number, timeZone: string): LocalParts {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        hourCycle: 'h23',
    }).formatToParts(new Date(instant))
    const read = (type: string) => Number(parts.find(part => part.type === type)?.value ?? 0)
    return {
        year: read('year'),
        month: read('month'),
        day: read('day'),
        // Some environments report midnight as hour 24 with h23.
        hour: read('hour') % 24,
        minute: read('minute'),
        second: read('second'),
    }
}

function asUtc(parts: LocalParts): number {
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

/**
 * The UTC instant whose local reading in `timeZone` is the given wall-clock
 * time, or null when that wall-clock time never occurs (spring-forward
 * gap). Iterating the offset converges except across a transition, where
 * the final reading check rejects the guess.
 */
function zonedInstant(
    wall: { readonly year: number; readonly month: number; readonly day: number },
    hour: number,
    minute: number,
    timeZone: string
): number | null {
    const wanted: LocalParts = { ...wall, hour, minute, second: 0 }
    let instant = asUtc(wanted)
    for (let attempt = 0; attempt < 3; attempt++) {
        const delta = asUtc(wanted) - asUtc(localPartsAt(instant, timeZone))
        if (delta === 0) break
        instant += delta
    }
    const read = localPartsAt(instant, timeZone)
    if (
        read.year !== wanted.year ||
        read.month !== wanted.month ||
        read.day !== wanted.day ||
        read.hour !== wanted.hour ||
        read.minute !== wanted.minute
    )
        return null
    return instant
}

/**
 * The first instant strictly after `fromMs` whose local reading in the
 * schedule's time zone falls on one of its weekdays at its hour and
 * minute. A wall-clock time swallowed by a spring-forward jump is skipped
 * to the next matching weekday.
 */
export function nextAutomationRunAt(schedule: AgenticAutomationSchedule, fromMs: number): number {
    const days = new Set(schedule.daysOfWeek)
    const start = localPartsAt(fromMs, schedule.timeZone)
    for (let offset = 0; offset < 8; offset++) {
        const base = new Date(Date.UTC(start.year, start.month - 1, start.day + offset))
        const year = base.getUTCFullYear()
        const month = base.getUTCMonth() + 1
        const day = base.getUTCDate()
        if (!days.has(base.getUTCDay())) continue
        const instant = zonedInstant(
            { year, month, day },
            schedule.hour,
            schedule.minute,
            schedule.timeZone
        )
        if (instant !== null && instant > fromMs) return instant
    }
    // Unreachable for a validated schedule: eight consecutive days always
    // include a named weekday, and at most one can be swallowed by a jump.
    throw new AutomationScheduleError('This schedule has no next run.')
}
