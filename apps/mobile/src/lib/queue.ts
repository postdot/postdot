import type { PublicationSummary } from '@postdot/client'

import { dayKeyInTimeZone, deviceTimeZone, isValidTimeZone, parseDateTimeLocal } from './date-time'

export type QueuePublication = Pick<
    PublicationSummary,
    | 'id'
    | 'postId'
    | 'channelId'
    | 'channelName'
    | 'channelProfileId'
    | 'state'
    | 'scheduledAt'
    | 'publishedAt'
    | 'externalUrl'
    | 'deliveryMode'
    | 'reviewState'
    | 'postTitle'
    | 'sourceExcerpt'
    | 'draftReviewState'
    | 'errorMessage'
    | 'mediaCount'
    | 'mediaAssetIds'
    | 'draftRevision'
    | 'tagIds'
    | 'assigneeUserId'
    | 'unresolvedCommentCount'
    | 'clientReview'
>

export interface QueueDayGroup {
    /** `YYYY-MM-DD` in the group time zone. */
    readonly dayKey: string
    readonly items: readonly QueuePublication[]
}

export interface QueueGroups {
    readonly attention: readonly QueuePublication[]
    /** Upcoming scheduled work grouped by its day, earliest day first. */
    readonly days: readonly QueueDayGroup[]
    /** Planned work waiting to be confirmed, never counted as scheduled. */
    readonly planned: readonly QueuePublication[]
    /** Undated drafts and undated scheduled work, shown last as one group. */
    readonly drafts: readonly QueuePublication[]
    readonly published: readonly QueuePublication[]
    /** Out of the queue, kept so that they can go back to drafts. */
    readonly cancelled: readonly QueuePublication[]
}

/** The day after `key` (`YYYY-MM-DD` civil arithmetic, DST-safe). */
export function nextDayKey(key: string): string {
    const parts = key.split('-').map(Number)
    const shifted = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]! + 1))
    const pad = (part: number) => String(part).padStart(2, '0')
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

/** Tomorrow's day key in the zone, for the queue day headings. */
export function tomorrowDayKey(now: number, timeZone?: string): string {
    return nextDayKey(dayKey(now, timeZone))
}

/** Work that waits on a person: failures, uncertain outcomes, due manual posts, reviews. */
export function needsAttention(item: QueuePublication, now: number): boolean {
    if (item.state === 'failed' || item.state === 'ambiguous') return true
    if (
        item.draftReviewState === 'review_required' &&
        item.state !== 'published' &&
        item.state !== 'cancelled'
    )
        return true
    if (
        item.deliveryMode === 'manual' &&
        item.state === 'scheduled' &&
        item.scheduledAt !== null &&
        item.scheduledAt <= now
    )
        return true
    return false
}

export function groupQueue(
    items: readonly QueuePublication[],
    now: number = Date.now(),
    timeZone?: string
): QueueGroups {
    const zone = resolveTimeZone(timeZone)
    const attention: QueuePublication[] = []
    const planned: QueuePublication[] = []
    const drafts: QueuePublication[] = []
    const published: QueuePublication[] = []
    const cancelled: QueuePublication[] = []
    const byDay = new Map<string, QueuePublication[]>()
    for (const item of items) {
        if (item.state === 'published') published.push(item)
        else if (item.state === 'cancelled') cancelled.push(item)
        else if (item.state === 'planned') planned.push(item)
        else if (needsAttention(item, now)) attention.push(item)
        else if (item.state === 'draft' || item.scheduledAt === null) drafts.push(item)
        else {
            const key = dayKeyInTimeZone(item.scheduledAt, zone)
            const list = byDay.get(key) ?? []
            list.push(item)
            byDay.set(key, list)
        }
    }
    const bySchedule = (a: QueuePublication, b: QueuePublication) =>
        (a.scheduledAt ?? Number.MAX_SAFE_INTEGER) - (b.scheduledAt ?? Number.MAX_SAFE_INTEGER)
    attention.sort(bySchedule)
    planned.sort(bySchedule)
    drafts.sort(bySchedule)
    const days = [...byDay.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([dayKey, dayItems]) => {
            dayItems.sort(bySchedule)
            return { dayKey, items: dayItems }
        })
    published.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    cancelled.sort((a, b) => (b.scheduledAt ?? 0) - (a.scheduledAt ?? 0))
    return { attention, days, planned, drafts, published, cancelled }
}

export function dayKey(timestamp: number, timeZone?: string): string {
    return dayKeyInTimeZone(timestamp, resolveTimeZone(timeZone))
}

export function groupByDay(
    items: readonly QueuePublication[],
    timeZone?: string
): ReadonlyMap<string, readonly QueuePublication[]> {
    const zone = resolveTimeZone(timeZone)
    const groups = new Map<string, QueuePublication[]>()
    for (const item of items) {
        if (item.scheduledAt === null) continue
        const key = dayKey(item.scheduledAt, zone)
        const list = groups.get(key) ?? []
        list.push(item)
        groups.set(key, list)
    }
    for (const list of groups.values()) {
        list.sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0))
    }
    return groups
}

export interface MonthCell {
    /** Midday in the grid zone, so the cell day never shifts across DST edges. */
    readonly timestamp: number
    readonly day: number
    readonly inMonth: boolean
    readonly key: string
}

/** Monday-first month grid, matching the web Calendar contract in DESIGN.md. */
export function buildMonthGrid(
    year: number,
    month: number,
    timeZone?: string
): readonly MonthCell[] {
    const zone = resolveTimeZone(timeZone)
    const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay()
    const mondayOffset = (firstWeekday + 6) % 7
    const cells: MonthCell[] = []
    for (let index = 0; index < 42; index += 1) {
        const civil = new Date(Date.UTC(year, month, 1 - mondayOffset + index))
        const cellYear = civil.getUTCFullYear()
        const cellMonth = civil.getUTCMonth()
        const cellDay = civil.getUTCDate()
        const pad = (part: number) => String(part).padStart(2, '0')
        const key = `${cellYear}-${pad(cellMonth + 1)}-${pad(cellDay)}`
        const parsed = parseDateTimeLocal(`${key}T12:00`, zone)
        cells.push({
            timestamp:
                typeof parsed === 'number' ? parsed : Date.UTC(cellYear, cellMonth, cellDay, 12),
            day: cellDay,
            inMonth: cellMonth === month,
            key,
        })
    }
    return cells
}

function resolveTimeZone(timeZone?: string): string {
    return timeZone !== undefined && isValidTimeZone(timeZone) ? timeZone : deviceTimeZone()
}

/**
 * The one time a row shows, chosen by state like the web `deliveredAt`:
 * published work reads when it went out, everything else when it is due.
 */
export function deliveredAt(
    item: Pick<QueuePublication, 'state' | 'scheduledAt' | 'publishedAt'>
): number | null {
    return item.state === 'published' ? (item.publishedAt ?? item.scheduledAt) : item.scheduledAt
}

/**
 * Append the next page of a cursor list, skipping rows the first page already
 * shows. The cursor always comes from the newer page.
 */
export function mergePage<T extends { readonly id: string }>(
    base: { readonly publications: readonly T[]; readonly nextCursor: string | null },
    next: { readonly publications: readonly T[]; readonly nextCursor: string | null }
): { readonly publications: readonly T[]; readonly nextCursor: string | null } {
    const seen = new Set(base.publications.map(item => item.id))
    return {
        publications: [
            ...base.publications,
            ...next.publications.filter(item => !seen.has(item.id)),
        ],
        nextCursor: next.nextCursor,
    }
}

export function publicationTitle(item: QueuePublication): string {
    return item.postTitle ?? item.sourceExcerpt ?? ''
}
