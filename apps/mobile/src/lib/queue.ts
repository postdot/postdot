import type { PublicationSummary } from '@postdot/client'

export type QueuePublication = Pick<
    PublicationSummary,
    | 'id'
    | 'postId'
    | 'channelId'
    | 'channelName'
    | 'state'
    | 'scheduledAt'
    | 'publishedAt'
    | 'deliveryMode'
    | 'postTitle'
    | 'sourceExcerpt'
    | 'draftReviewState'
    | 'errorMessage'
    | 'mediaCount'
>

export interface QueueGroups {
    readonly attention: readonly QueuePublication[]
    readonly upcoming: readonly QueuePublication[]
    readonly drafts: readonly QueuePublication[]
    readonly published: readonly QueuePublication[]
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
    now: number = Date.now()
): QueueGroups {
    const attention: QueuePublication[] = []
    const upcoming: QueuePublication[] = []
    const drafts: QueuePublication[] = []
    const published: QueuePublication[] = []
    for (const item of items) {
        if (item.state === 'published') published.push(item)
        else if (item.state === 'cancelled') continue
        else if (needsAttention(item, now)) attention.push(item)
        else if (item.state === 'draft') drafts.push(item)
        else upcoming.push(item)
    }
    const bySchedule = (a: QueuePublication, b: QueuePublication) =>
        (a.scheduledAt ?? Number.MAX_SAFE_INTEGER) - (b.scheduledAt ?? Number.MAX_SAFE_INTEGER)
    attention.sort(bySchedule)
    upcoming.sort(bySchedule)
    drafts.sort(bySchedule)
    published.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    return { attention, upcoming, drafts, published }
}

export function dayKey(timestamp: number): string {
    const date = new Date(timestamp)
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${date.getFullYear()}-${month}-${day}`
}

export function groupByDay(
    items: readonly QueuePublication[]
): ReadonlyMap<string, readonly QueuePublication[]> {
    const groups = new Map<string, QueuePublication[]>()
    for (const item of items) {
        if (item.scheduledAt === null) continue
        const key = dayKey(item.scheduledAt)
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
    readonly date: Date
    readonly inMonth: boolean
    readonly key: string
}

/** Monday-first month grid, matching the web Calendar contract in DESIGN.md. */
export function buildMonthGrid(year: number, month: number): readonly MonthCell[] {
    const first = new Date(year, month, 1)
    const mondayOffset = (first.getDay() + 6) % 7
    const start = new Date(year, month, 1 - mondayOffset)
    const cells: MonthCell[] = []
    for (let index = 0; index < 42; index += 1) {
        const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
        cells.push({ date, inMonth: date.getMonth() === month, key: dayKey(date.getTime()) })
    }
    return cells
}

export function publicationTitle(item: QueuePublication): string {
    return item.postTitle ?? item.sourceExcerpt ?? ''
}
