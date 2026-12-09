import { parseDateTimeLocal, toDateTimeLocal } from '@/lib/date-time'

export type DeliveryMode = 'manual' | 'automatic'

const calendarDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/
const calendarTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export interface PublicationTargetDraft {
    readonly id: string
    readonly channelId: string
    readonly content: string
    readonly deliveryMode: DeliveryMode
    readonly scheduledAt: string
}

/** A round hour at least one hour ahead: never past, easy to read (ADR-103 §6). */
export function nextScheduleSlot(timeZone = 'UTC', now = Date.now()): string {
    return toDateTimeLocal(Math.ceil((now + 3_600_000) / 3_600_000) * 3_600_000, timeZone)
}

export function createPublicationTarget(
    channelId = '',
    timeZone = 'UTC',
    calendarDate?: string
): PublicationTargetDraft {
    return {
        id: crypto.randomUUID(),
        channelId,
        content: '',
        deliveryMode: 'manual',
        scheduledAt: calendarDateTimeLocal(calendarDate) ?? nextScheduleSlot(timeZone),
    }
}

/**
 * Recovery restores a saved slot verbatim, so a draft written yesterday can carry a time that
 * has passed (ADR-103 §6). Move each past slot to the next valid one and say so; slots that
 * are still ahead, empty and unparsable values stay untouched.
 */
export function movePastScheduledSlots<T extends { readonly scheduledAt: string }>(
    targets: readonly T[],
    defaultScheduledAt: string,
    timeZone: string,
    now = Date.now()
): { readonly targets: T[]; readonly defaultScheduledAt: string; readonly moved: boolean } {
    const slot = nextScheduleSlot(timeZone, now)
    const isPast = (value: string) => {
        const parsed = parseDateTimeLocal(value, timeZone)
        return typeof parsed === 'number' && parsed < now
    }
    let moved = false
    const nextTargets = targets.map(target => {
        if (!isPast(target.scheduledAt)) return target
        moved = true
        return { ...target, scheduledAt: slot }
    })
    if (isPast(defaultScheduledAt)) moved = true

    return {
        targets: nextTargets,
        defaultScheduledAt: isPast(defaultScheduledAt) ? slot : defaultScheduledAt,
        moved,
    }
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
