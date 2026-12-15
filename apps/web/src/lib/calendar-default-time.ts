import { getZonedDateTimeParts, parseDateTimeLocal } from './date-time'

/**
 * The time a calendar tap on a day proposes for a new post (audit C4): nine in the
 * morning on another day, and the next full hour of the project's own clock when
 * that morning has already passed today.
 *
 * The wall clock is resolved through the project zone instead of by shifting UTC by
 * a count of hours. A DST transition moves the offset between the tapped day and
 * nine o'clock, and a zone such as Asia/Kolkata or Asia/Kathmandu puts its hour
 * boundaries on :30 and :45, so neither the morning nor "the next hour" is a whole
 * UTC hour there.
 */
export function defaultTimeOn(day: Date, timeZone: string, now = Date.now()): Date {
    const target = getZonedDateTimeParts(day.getTime(), timeZone)
    const today = getZonedDateTimeParts(now, timeZone)
    const sameDay =
        target.year === today.year && target.month === today.month && target.day === today.day
    const morning = wallClockInstant(target, 9, timeZone)
    if (!sameDay || morning > now) return new Date(morning)
    return new Date(nextWholeHourOn(now, timeZone))
}

type CivilDate = ReturnType<typeof getZonedDateTimeParts>

/**
 * The instant of `hour`:00 wall clock on that civil day, in the zone. A zone that
 * skips or repeats the hour moves the answer to the nearest hour it does have, so a
 * transition day still gets a time a person can keep.
 */
function wallClockInstant(civil: CivilDate, hour: number, timeZone: string): number {
    for (const probe of [hour, hour + 1, hour - 1, hour + 2]) {
        const resolved = parseDateTimeLocal(
            toCivilText(civil.year, civil.month, civil.day, probe),
            timeZone
        )
        if (typeof resolved === 'number') return resolved
    }
    return Date.UTC(civil.year, civil.month - 1, civil.day, hour, 0)
}

/** `2026-09-01T09:00`, the civil form the zone resolver reads. */
function toCivilText(year: number, month: number, day: number, hour: number): string {
    return (
        `${`${year}`.padStart(4, '0')}-${`${month}`.padStart(2, '0')}-${`${day}`.padStart(2, '0')}` +
        `T${`${hour}`.padStart(2, '0')}:00`
    )
}

/**
 * The next full hour on the zone's clock. Seconds pass unchanged in every zone and
 * every current offset is a whole number of minutes, so the wall minute is exactly
 * the distance since the zone's own hour began: adding an hour to that boundary
 * lands on :00 in the zone, whether its offset ends in :00, :30 or :45.
 */
function nextWholeHourOn(now: number, timeZone: string): number {
    const parts = getZonedDateTimeParts(now, timeZone)
    const intoHour = parts.minute * 60_000 + (now % 60_000)
    return now - intoHour + 3_600_000
}
