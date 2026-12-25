import type { ChannelListItem } from '@postdot/client'

import { parseDateTimeLocal, toDateTimeLocal } from '@/lib/date-time'
import { randomId } from '@/lib/random-id'

export type DeliveryMode = 'manual' | 'automatic'

const calendarDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/
const calendarTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export interface PublicationTargetDraft {
    readonly id: string
    readonly channelId: string
    readonly content: string
    readonly deliveryMode: DeliveryMode
    readonly scheduledAt: string
    /**
     * The replies this channel publishes under its first message. A channel that publishes
     * threads offers the split while the text is being written, so the replies belong to the
     * composition and survive a reload (QA N2).
     */
    readonly thread?: PublicationThreadMessageDraft[]
    /**
     * Values for this network alone, by JSON pointer, set in the phone app. Studio shows them once
     * the post is created, and keeps them until then.
     */
    readonly fields?: Readonly<Record<string, unknown>>
}

/** One message after the first: its own words, and nothing else until the channel is added. */
export interface PublicationThreadMessageDraft {
    readonly text: string
}

/**
 * A round hour at least one hour ahead: never past, easy to read (ADR-103 §6). Rounding to
 * an absolute hour can land on the doubled fall-back hour in a DST zone, which the picker
 * rejects as ambiguous, so advance until the civil time is valid and unambiguous.
 */
export function nextScheduleSlot(timeZone = 'UTC', now = Date.now()): string {
    let candidate = Math.ceil((now + 3_600_000) / 3_600_000) * 3_600_000
    for (let attempt = 0; attempt < 48; attempt += 1) {
        const slot = toDateTimeLocal(candidate, timeZone)
        if (slot !== '' && typeof parseDateTimeLocal(slot, timeZone) === 'number') return slot
        candidate += 3_600_000
    }

    return toDateTimeLocal(candidate, timeZone)
}

export function createPublicationTarget(
    channel?: Pick<ChannelListItem, 'id' | 'defaultDeliveryMode'>,
    timeZone = 'UTC',
    calendarDate?: string
): PublicationTargetDraft {
    return {
        id: randomId(),
        channelId: channel?.id ?? '',
        content: '',
        deliveryMode: channel?.defaultDeliveryMode ?? 'manual',
        scheduledAt: calendarDateTimeLocal(calendarDate) ?? nextScheduleSlot(timeZone),
    }
}

/**
 * A wall time in the project zone that has already passed cannot become a future publication
 * (ADR-103 §6). Unparsable and empty values are left to the picker's own message.
 */
export function isPastSchedule(value: string, timeZone: string, now = Date.now()) {
    const parsed = parseDateTimeLocal(value, timeZone)
    return typeof parsed === 'number' && parsed < now
}

/**
 * Recovery restores a saved slot verbatim, so a draft written yesterday can carry a time that
 * has passed (ADR-103 §6). Move each past slot independently: keep its clock time and step
 * whole days forward until the result is ahead and unambiguous, so customized per-channel
 * times stay distinct. Slots still ahead, empty and unparsable values stay untouched.
 */
export function movePastScheduledSlots<T extends { readonly scheduledAt: string }>(
    targets: readonly T[],
    defaultScheduledAt: string,
    timeZone: string,
    now = Date.now()
): { readonly targets: T[]; readonly defaultScheduledAt: string; readonly moved: boolean } {
    const move = (value: string): string => {
        const replacement = nextValidSameClockTime(value, timeZone, now)
        return replacement ?? nextScheduleSlot(timeZone, now)
    }
    const needsMove = (value: string) => {
        const parsed = parseDateTimeLocal(value, timeZone)
        return (
            (typeof parsed === 'number' && parsed < now) ||
            parsed === 'ambiguous' ||
            parsed === 'nonexistent'
        )
    }
    let moved = false
    const nextTargets = targets.map(target => {
        if (!needsMove(target.scheduledAt)) return target
        moved = true
        return { ...target, scheduledAt: move(target.scheduledAt) }
    })
    const nextDefaultScheduledAt = needsMove(defaultScheduledAt)
        ? move(defaultScheduledAt)
        : defaultScheduledAt
    if (nextDefaultScheduledAt !== defaultScheduledAt) moved = true

    return {
        targets: nextTargets,
        defaultScheduledAt: nextDefaultScheduledAt,
        moved,
    }
}

const civilDateTimePattern = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/

function nextValidSameClockTime(value: string, timeZone: string, now: number): string | undefined {
    const match = civilDateTimePattern.exec(value)
    if (match === null) return undefined

    const today = toDateTimeLocal(now, timeZone).slice(0, 10)
    let date = match[1]! > today ? match[1]! : today
    for (let attempt = 0; attempt < 370; attempt += 1) {
        const candidate = `${date}T${match[2]!}`
        const parsed = parseDateTimeLocal(candidate, timeZone)
        if (typeof parsed === 'number' && parsed > now) return candidate
        date = addCalendarDay(date)
    }

    return undefined
}

function addCalendarDay(date: string): string {
    const [year, month, day] = date.split('-').map(Number)
    const next = new Date(0)
    next.setUTCFullYear(year!, month! - 1, day!)
    next.setUTCHours(0, 0, 0, 0)
    next.setUTCDate(next.getUTCDate() + 1)

    return `${`${next.getUTCFullYear()}`.padStart(4, '0')}-${`${next.getUTCMonth() + 1}`.padStart(2, '0')}-${`${next.getUTCDate()}`.padStart(2, '0')}`
}

export function parseCalendarDate(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined

    const match = calendarDatePattern.exec(value)
    if (match === null) return undefined

    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    if (year < 1 || year > 9999 || month < 1 || month > 12) return undefined

    const candidate = new Date(0)
    candidate.setUTCFullYear(year, month - 1, day)
    candidate.setUTCHours(0, 0, 0, 0)

    return candidate.getUTCFullYear() === year &&
        candidate.getUTCMonth() === month - 1 &&
        candidate.getUTCDate() === day
        ? value
        : undefined
}

export function parseCalendarTime(value: unknown): string | undefined {
    return typeof value === 'string' && calendarTimePattern.test(value) ? value : undefined
}

export function calendarDateTimeLocal(value: unknown, time: unknown = '09:00'): string | undefined {
    const calendarDate = parseCalendarDate(value)
    const calendarTime = parseCalendarTime(time) ?? '09:00'
    return calendarDate === undefined ? undefined : `${calendarDate}T${calendarTime}`
}
