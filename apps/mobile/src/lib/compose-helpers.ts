import {
    civilFromTimestamp,
    formatCivilDate,
    formatCivilTime,
    formatLocaleNumber,
    formatScheduledDateTime,
    timestampFromCivil,
    type CivilDateTime,
} from './dates'
import type { MobileLocale } from './i18n'

/**
 * Pure decisions for the composer toolbar and schedule pill, kept out of
 * the screen so the limits, the submit affordance and the summary text are
 * unit tested without a device. The screen only renders what these return.
 */

/**
 * Warning threshold for the character counter: within this many graphemes
 * of the tightest limit the counter warns, past the limit it errors.
 */
export const COUNTER_WARNING_REMAINING = 20

/** The toolbar counter text: the count alone, or against the tightest limit. */
export function formatCharacterCounter(
    count: number,
    limit: number | null,
    locale: MobileLocale
): string {
    const shown = formatLocaleNumber(locale, count)
    return limit === null ? shown : `${shown} / ${formatLocaleNumber(locale, limit)}`
}

export type CharacterCounterState = 'ok' | 'warning' | 'over'

/** Counter state against the tightest selected limit. No limit always reads ok. */
export function characterCounterState(count: number, limit: number | null): CharacterCounterState {
    if (limit === null) return 'ok'
    if (count > limit) return 'over'
    if (limit - count <= COUNTER_WARNING_REMAINING) return 'warning'
    return 'ok'
}

/** Once the post exists, retrying tags cannot change the text that was sent. */
export function composeTextEditable(status: {
    readonly draftLoaded: boolean
    readonly busy: boolean
    readonly leaving: boolean
    readonly created: boolean
}) {
    return status.draftLoaded && !status.busy && !status.leaving && !status.created
}

export type ComposeAction = 'draft' | 'publish'

/**
 * The compact primary action of the sticky toolbar: scheduling makes the
 * primary button publish at the chosen time, and with no schedule chosen
 * the primary button saves a draft. Publishing now is a
 * choice of the schedule sheet.
 */
export function composePrimaryAction(scheduled: boolean): ComposeAction {
    return scheduled ? 'publish' : 'draft'
}

/**
 * The channels a fresh composer opens with: the channel the person came
 * from when one is named and still exists, else the last-used selection
 * limited to channels that still exist, else none. Never every channel.
 */
export function resolvePreselectChannelIds(input: {
    readonly availableIds: readonly string[]
    readonly initialChannelId: string | null
    readonly storedChannelIds: readonly string[] | null
}): string[] {
    const available = new Set(input.availableIds)
    if (input.initialChannelId !== null && available.has(input.initialChannelId)) {
        return [input.initialChannelId]
    }
    if (input.storedChannelIds === null) return []
    return [...new Set(input.storedChannelIds)].filter(channelId => available.has(channelId))
}

/**
 * The schedule pill text for one wall-clock value in the project zone.
 * A wall-clock time that does not exist or happens twice still shows its
 * own parts, matching the picker labels.
 */
export function formatScheduleSummary(
    locale: MobileLocale,
    civil: CivilDateTime,
    projectTimeZone: string,
    viewerTimeZone?: string
): string {
    const parsed = timestampFromCivil(civil, projectTimeZone)
    if (typeof parsed === 'number') {
        return formatScheduledDateTime(locale, parsed, projectTimeZone, viewerTimeZone)
    }
    return `${formatCivilDate(locale, civil, projectTimeZone, viewerTimeZone)} ${formatCivilTime(locale, civil, projectTimeZone, viewerTimeZone)}`
}

/**
 * The wall-clock time a composer opens on when Calendar sends a day it was
 * showing. A day still ahead takes 09:00, the ordinary publishing hour; a
 * day that has already started takes the next full hour, so the prefilled
 * schedule is never one the server has to refuse. A key that is not a real
 * day yields null and the composer keeps its own default.
 */
export function seedScheduleFromDay(
    dayKey: string,
    now: number,
    timeZone: string
): CivilDateTime | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim())
    if (match === null) return null
    const parts = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
    }
    const probe = new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
    if (
        probe.getUTCFullYear() !== parts.year ||
        probe.getUTCMonth() !== parts.month - 1 ||
        probe.getUTCDate() !== parts.day
    ) {
        return null
    }
    const morning: CivilDateTime = { ...parts, hour: 9, minute: 0 }
    const morningTimestamp = timestampFromCivil(morning, timeZone)
    if (typeof morningTimestamp === 'number' && morningTimestamp > now) return morning
    const nextHour = Math.ceil((now + 3_600_000) / 3_600_000) * 3_600_000
    return civilFromTimestamp(nextHour, timeZone)
}
