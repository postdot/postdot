import type { QueueGroups, QueuePublication } from './queue'

/**
 * Pure feed shaping for the queue screen: the four filter chips, the
 * per-chip counts, and the flat row list a virtualized list renders.
 * Section order and grouping stay owned by `groupQueue`; this module only
 * selects and flattens what that grouping produced.
 */

export type QueueFilter = 'all' | 'scheduled' | 'drafts' | 'attention'

export type QueueSectionId = 'attention' | 'upcoming' | 'drafts' | 'published'

export type QueueRow =
    | { readonly kind: 'header'; readonly key: string; readonly section: QueueSectionId }
    | { readonly kind: 'item'; readonly key: string; readonly item: QueuePublication }

export interface QueueFilterCounts {
    readonly all: number
    readonly scheduled: number
    readonly drafts: number
    readonly attention: number
}

const sectionOrder: readonly QueueSectionId[] = ['attention', 'upcoming', 'drafts', 'published']

/** Live counts for the filter chips, from the same groups the list shows. */
export function queueFilterCounts(groups: QueueGroups): QueueFilterCounts {
    return {
        all:
            groups.attention.length +
            groups.upcoming.length +
            groups.drafts.length +
            groups.published.length,
        scheduled: groups.upcoming.length,
        drafts: groups.drafts.length,
        attention: groups.attention.length,
    }
}

/** The groups one filter chip shows. `all` keeps every section in queue order. */
export function filterGroups(groups: QueueGroups, filter: QueueFilter): QueueGroups {
    switch (filter) {
        case 'scheduled':
            return { attention: [], upcoming: groups.upcoming, drafts: [], published: [] }
        case 'drafts':
            return { attention: [], upcoming: [], drafts: groups.drafts, published: [] }
        case 'attention':
            return { attention: groups.attention, upcoming: [], drafts: [], published: [] }
        case 'all':
            return groups
    }
}

/**
 * Flatten the filtered groups into typed list rows: one header row per
 * non-empty section, then that section's publications. Empty sections
 * never emit a header, so a filtered view reads as one calm list.
 */
export function flattenQueue(groups: QueueGroups, filter: QueueFilter): readonly QueueRow[] {
    const visible = filterGroups(groups, filter)
    const rows: QueueRow[] = []
    for (const section of sectionOrder) {
        const items = visible[section]
        if (items.length === 0) continue
        rows.push({ kind: 'header', key: `header:${section}`, section })
        for (const item of items) {
            rows.push({ kind: 'item', key: `publication:${item.id}`, item })
        }
    }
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
