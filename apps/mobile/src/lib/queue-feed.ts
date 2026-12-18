import type { QueueGroups, QueuePublication } from './queue'

/**
 * Pure feed shaping for the queue screen: the four underline tabs, their
 * counts, and the flat row list a virtualized list renders. Section order
 * and day grouping stay owned by `groupQueue`; this module only selects
 * and flattens what that grouping produced.
 */

export type QueueFilter = 'all' | 'scheduled' | 'planned' | 'drafts' | 'attention'

export type QueueSectionId = 'attention' | 'planned' | 'drafts' | 'published'

export type QueueRow =
    | { readonly kind: 'header'; readonly key: string; readonly section: QueueSectionId }
    | {
          readonly kind: 'header'
          readonly key: string
          readonly section: 'day'
          readonly dayKey: string
      }
    | { readonly kind: 'item'; readonly key: string; readonly item: QueuePublication }

export interface QueueFilterCounts {
    readonly all: number
    readonly scheduled: number
    readonly planned: number
    readonly drafts: number
    readonly attention: number
}

/** The three figures on the queue overview strip, Studio's summary counts. */
export interface OverviewCounts {
    readonly scheduled: number
    readonly planned: number
    readonly failed: number
}

/**
 * Overview strip counts from the same groups the list shows: scheduled
 * day-grouped work, planned work waiting to be confirmed, and failed work
 * inside the attention group. Each figure opens its matching filter.
 */
export function overviewCounts(groups: QueueGroups): OverviewCounts {
    return {
        scheduled: scheduledCount(groups),
        planned: groups.planned.length,
        failed: groups.attention.filter(item => item.state === 'failed').length,
    }
}

export function scheduledCount(groups: QueueGroups): number {
    return groups.days.reduce((total, day) => total + day.items.length, 0)
}

/** Live counts for the filter tabs, from the same groups the list shows. */
export function queueFilterCounts(groups: QueueGroups): QueueFilterCounts {
    const scheduled = scheduledCount(groups)
    return {
        all:
            groups.attention.length +
            scheduled +
            groups.planned.length +
            groups.drafts.length +
            groups.published.length,
        scheduled,
        planned: groups.planned.length,
        drafts: groups.drafts.length,
        attention: groups.attention.length,
    }
}

/** The groups one filter tab shows. `all` keeps every section in queue order. */
export function filterGroups(groups: QueueGroups, filter: QueueFilter): QueueGroups {
    switch (filter) {
        case 'scheduled':
            return { attention: [], days: groups.days, planned: [], drafts: [], published: [] }
        case 'planned':
            return {
                attention: [],
                days: [],
                planned: groups.planned,
                drafts: [],
                published: [],
            }
        case 'drafts':
            return { attention: [], days: [], planned: [], drafts: groups.drafts, published: [] }
        case 'attention':
            return {
                attention: groups.attention,
                days: [],
                planned: [],
                drafts: [],
                published: [],
            }
        case 'all':
            return groups
    }
}

/**
 * Flatten the filtered groups into typed list rows: Needs attention first,
 * then upcoming work under its day headings, then the undated group and
 * published work. Empty sections never emit a header, so a filtered view
 * reads as one calm list.
 */
export function flattenQueue(groups: QueueGroups, filter: QueueFilter): readonly QueueRow[] {
    const visible = filterGroups(groups, filter)
    const rows: QueueRow[] = []
    const pushSection = (section: QueueSectionId, items: readonly QueuePublication[]) => {
        if (items.length === 0) return
        rows.push({ kind: 'header', key: `header:${section}`, section })
        for (const item of items) {
            rows.push({ kind: 'item', key: `publication:${item.id}`, item })
        }
    }
    pushSection('attention', visible.attention)
    for (const day of visible.days) {
        if (day.items.length === 0) continue
        rows.push({
            kind: 'header',
            key: `header:day:${day.dayKey}`,
            section: 'day',
            dayKey: day.dayKey,
        })
        for (const item of day.items) {
            rows.push({ kind: 'item', key: `publication:${item.id}`, item })
        }
    }
    pushSection('planned', visible.planned)
    pushSection('drafts', visible.drafts)
    pushSection('published', visible.published)
    return rows
}

/**
 * The recycling type for one row. Headers pool separately from cards, and
 * cards carrying a thumbnail pool separately from plain cards, so a
 * recycled card never has to resize a thumbnail slot it does not own.
 */
export function queueRowType(
    row: QueueRow,
    hasThumbnail: (item: QueuePublication) => boolean
): string {
    if (row.kind === 'header') return 'header'
    return hasThumbnail(row.item) ? 'item-media' : 'item'
}
