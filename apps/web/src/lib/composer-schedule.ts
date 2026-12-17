import { getZonedDateTimeParts, parseDateTimeLocal, toDateTimeLocal } from './date-time'
import { calendarDateTimeLocal } from './publication-authoring'

/** The cadence slice a composer reads to name whose posting time a slot is. */
export interface ComposerSlotChannel {
    readonly channelId: string
    readonly name: string
    readonly timeZone: string
    readonly slots: readonly { readonly weekday: number; readonly minuteOfDay: number }[]
}

/** The cadence reads two composers share, so one read feeds the field and the line. */
export const composerSlotQueryKey = (projectId: string, channelIds: readonly string[]) =>
    ['channel-free-slot', projectId, channelIds.join(',')] as const

export const composerCadenceQueryKey = (projectId: string, channelId: string) =>
    ['channel-cadence', projectId, channelId] as const

/** The channels a set of drafts posts to, in one stable order for a shared cache key. */
export function composerChannelIds(targets: readonly { readonly channelId: string }[]): string[] {
    return [...new Set(targets.map(target => target.channelId))].sort()
}

const quarterMs = 15 * 60_000

/**
 * The next quarter hour on the project's clock, strictly ahead of `now`: 10:07
 * lands on 10:15, 10:15 lands on 10:30 (ADR-103 §6 — a default is never a time
 * that already passed). A zone that skips the hour steps forward until the wall
 * time exists, so a DST transition still proposes a time a person can keep.
 */
export function nextQuarterHour(timeZone = 'UTC', now = Date.now()): string {
    let candidate = Math.ceil(now / quarterMs) * quarterMs
    if (candidate <= now) candidate += quarterMs
    for (let attempt = 0; attempt < 96; attempt += 1) {
        const slot = toDateTimeLocal(candidate, timeZone)
        if (slot !== '' && typeof parseDateTimeLocal(slot, timeZone) === 'number') return slot
        candidate += quarterMs
    }
    return toDateTimeLocal(candidate, timeZone)
}

/**
 * The schedule a freshly opened composer proposes (QA 0.8.0 N7). A time the
 * person asked for stands while it is still ahead; a time that already passed —
 * a calendar day tapped after its nine o'clock, or today's date carried in from
 * a header button — is replaced, never kept. The replacement is the next free
 * queue slot on the chosen channels when one exists, and the next quarter hour
 * on the project's clock otherwise. Never in the past.
 */
export function composerScheduleFor({
    calendarDate,
    calendarTime,
    freeSlotAt,
    timeZone,
    now = Date.now(),
}: {
    readonly calendarDate?: string
    readonly calendarTime?: string
    readonly freeSlotAt?: number
    readonly timeZone: string
    readonly now?: number
}): string {
    const requested = calendarDateTimeLocal(calendarDate, calendarTime)
    if (requested !== undefined) {
        const parsed = parseDateTimeLocal(requested, timeZone)
        if (typeof parsed === 'number' && parsed > now) return requested
    }
    if (freeSlotAt !== undefined && freeSlotAt > now) return toDateTimeLocal(freeSlotAt, timeZone)
    // A date alone still names a day, so keep it when the day is ahead; only the
    // clock time needs replacing on the day already running.
    if (
        requested !== undefined &&
        requested.slice(0, 10) > toDateTimeLocal(now, timeZone).slice(0, 10)
    ) {
        return `${requested.slice(0, 10)}T${nextQuarterHour(timeZone, now).slice(11)}`
    }
    return nextQuarterHour(timeZone, now)
}

/**
 * The channels whose own posting time the free slot is, in the channel's cadence
 * zone: the "whose slot, which weekday" a silent jump never said (QA 0.8.0 P2).
 * A returned instant is already the intersection of every slot-bearing channel,
 * so naming the channels that match it names why that time is the answer.
 */
export function freeSlotOwners({
    at,
    channels,
}: {
    readonly at: number
    readonly channels: readonly ComposerSlotChannel[]
}): ComposerSlotChannel[] {
    return channels.filter(channel => {
        if (channel.slots.length === 0) return false
        const parts = getZonedDateTimeParts(at, channel.timeZone)
        const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
        const minuteOfDay = parts.hour * 60 + parts.minute
        return channel.slots.some(
            slot => slot.weekday === weekday && slot.minuteOfDay === minuteOfDay
        )
    })
}
