import { rowsByPost, type PostRow } from './post-rows'
import type { QueueGroups, QueuePublication } from './queue'

/**
 * Pure feed shaping for the queue screen: the underline tabs, their
 * counts, and the flat row list a virtualized list renders. Section order
 * and day grouping stay owned by `groupQueue`; this module only selects
 * and flattens what that grouping produced.
 */

export type QueueFilter = 'all' | 'scheduled' | 'planned' | 'drafts' | 'attention' | 'cancelled'

export type QueueSectionId = 'attention' | 'planned' | 'drafts' | 'published' | 'cancelled'

export type QueueRow =
    | { readonly kind: 'header'; readonly key: string; readonly section: QueueSectionId }
    | {
          readonly kind: 'header'
          readonly key: string
          readonly section: 'day'
          readonly dayKey: string
      }
    | {
          readonly kind: 'post'
          readonly key: string
          readonly section: QueueSectionId | 'day'
          readonly post: PostRow
      }

export interface QueueFilterCounts {
    readonly all: number
    readonly scheduled: number
    readonly planned: number
    readonly drafts: number
    readonly attention: number
    /** Never part of `all`: cancelled work left the queue. */
    readonly cancelled: number
}

function postCount(items: readonly QueuePublication[]): number {
    return new Set(items.map(item => item.postId)).size
}

export function scheduledCount(groups: QueueGroups): number {
    return groups.days.reduce((total, day) => total + postCount(day.items), 0)
}

/** Live counts for the filter tabs, from the same groups the list shows. */
export function queueFilterCounts(groups: QueueGroups): QueueFilterCounts {
    const scheduled = scheduledCount(groups)
    return {
        all:
            postCount(groups.attention) +
            scheduled +
            postCount(groups.planned) +
            postCount(groups.drafts) +
            postCount(groups.published),
        scheduled,
        planned: postCount(groups.planned),
        drafts: postCount(groups.drafts),
        attention: postCount(groups.attention),
        cancelled: postCount(groups.cancelled),
    }
}

const noGroups: QueueGroups = {
    attention: [],
    days: [],
    planned: [],
    drafts: [],
    published: [],
    cancelled: [],
}

/** The groups one filter tab shows. `all` keeps the whole queue, without cancelled work. */
export function filterGroups(groups: QueueGroups, filter: QueueFilter): QueueGroups {
    switch (filter) {
        case 'scheduled':
            return { ...noGroups, days: groups.days }
        case 'planned':
            return { ...noGroups, planned: groups.planned }
        case 'drafts':
            return { ...noGroups, drafts: groups.drafts }
        case 'attention':
            return { ...noGroups, attention: groups.attention }
        case 'cancelled':
            return { ...noGroups, cancelled: groups.cancelled }
        case 'all':
            return { ...groups, cancelled: [] }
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
        for (const post of rowsByPost(items)) {
            rows.push({ kind: 'post', key: `post:${post.key}`, section, post })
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
        for (const post of rowsByPost(day.items)) {
            rows.push({ kind: 'post', key: `post:${post.key}`, section: 'day', post })
        }
    }
    pushSection('planned', visible.planned)
    pushSection('drafts', visible.drafts)
    pushSection('published', visible.published)
    pushSection('cancelled', visible.cancelled)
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
    return hasThumbnail(row.post.lead) ? 'post-media' : 'post'
}
