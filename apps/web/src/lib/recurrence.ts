import {
    nextRecurrenceInstants,
    zonedTimeToUtc,
    type PublicationRecurrence,
    type PublicationRecurrenceCadence,
} from '@postdot/core'

import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

import { createDateTimeFormatter } from './format'

/** The localized long name of a JavaScript weekday (0 Sunday to 6 Saturday). */
export function weekdayLongName(weekday: number, locale: string): string {
    // 2024-01-01 is a Monday; offset from there to the requested weekday.
    const monday = Date.UTC(2024, 0, 1)
    const offset = (weekday + 6) % 7
    return createDateTimeFormatter(locale, { weekday: 'long', timeZone: 'UTC' }).format(
        monday + offset * 86_400_000
    )
}

/** A wall-clock HH:mm rendered in the reader locale time style. */
export function recurrenceTimeLabel(time: string, locale: string, timeZone: string): string {
    const [hourText, minuteText] = time.split(':')
    const instant = zonedTimeToUtc(
        2024,
        1,
        1,
        Number(hourText) % 24,
        Number(minuteText) % 60,
        timeZone
    )
    return createDateTimeFormatter(locale, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
    }).format(instant)
}

/** The cadence half of the repetition summary, shared by rows and the panel. */
export function recurrenceCadenceSummary(
    recurrence: Pick<PublicationRecurrence, 'cadence' | 'maxRuns'>,
    locale: string,
    timeZone: string
): string {
    if (recurrence.cadence.kind === 'weekday') {
        const weekday = weekdayLongName(recurrence.cadence.weekday, locale)
        const time = recurrenceTimeLabel(recurrence.cadence.time, locale, timeZone)
        return recurrence.maxRuns === null
            ? m.publication_recurrence_weekday_summary({ weekday, time })
            : m.publication_recurrence_weekday_max_summary({
                  weekday,
                  time,
                  maxRuns: formatMessageNumber(recurrence.maxRuns),
              })
    }
    if (recurrence.cadence.intervalDays === 1)
        return recurrence.maxRuns === null
            ? m.publication_recurrence_daily_message()
            : m.publication_recurrence_daily_max_message({
                  maxRuns: formatMessageNumber(recurrence.maxRuns),
              })
    return recurrence.maxRuns === null
        ? m.publication_recurrence_summary({
              days: formatMessageNumber(recurrence.cadence.intervalDays),
          })
        : m.publication_recurrence_summary_max({
              days: formatMessageNumber(recurrence.cadence.intervalDays),
              maxRuns: formatMessageNumber(recurrence.maxRuns),
          })
}

/** The next three successor instants for a panel preview, honoring both stop rules. */
export function recurrencePreviewInstants(input: {
    readonly cadence: PublicationRecurrenceCadence
    readonly anchorAt: number
    readonly timeZone: string
    readonly runCount: number
    readonly maxRuns: number | null
    readonly endsAt: number | null
}): number[] {
    return nextRecurrenceInstants({
        cadence: input.cadence,
        anchorAt: input.anchorAt,
        afterAt: input.anchorAt,
        timeZone: input.timeZone,
        count: 3,
        runCount: input.runCount,
        maxRuns: input.maxRuns,
        endsAt: input.endsAt,
    })
}

/**
 * Whether the stored repetition must stay on in the panel: a saved scheduled
 * occurrence that is paused cannot have its recurrence switched off, because
 * clearing the pause would release the slot with no resume recompute. The
 * person resumes first (which recomputes the slot) or cancels the occurrence.
 * Drafts and terminal states deliver nothing here, so they stay switchable.
 */
export function recurrenceRepeatDisabled(
    state: string,
    recurrence: Pick<PublicationRecurrence, 'active' | 'paused'> | null | undefined
): boolean {
    return state === 'scheduled' && recurrence?.active === true && recurrence.paused === true
}

/** The yyyy-mm-dd wall date of an instant in the project zone, for date inputs. */
export function recurrenceEndsDateInput(endsAt: number, timeZone: string): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(endsAt)
    const values = new Map(parts.map(part => [part.type, part.value]))
    return `${values.get('year')}-${values.get('month')}-${values.get('day')}`
}

/** The last millisecond of a yyyy-mm-dd wall date in the project zone. */
export function recurrenceEndsAtFromDateInput(date: string, timeZone: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
    if (match === null) return null
    const endOfDay = zonedTimeToUtc(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        23,
        59,
        timeZone
    )
    return endOfDay + 59_999
}
