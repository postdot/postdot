import { rowsByChannel, rowsByPost, type PostRow } from './post-rows'
import {
    deliveredAt,
    groupQueue,
    needsAttention,
    type QueueGroups,
    type QueuePublication,
} from './queue'

/**
 * Pure feed shaping for the queue screen: the underline tabs, their
 * counts, and the flat row list a virtualized list renders. Section order
 * and day grouping stay owned by `groupQueue`; this module only selects
 * and flattens what that grouping produced.
 */

export type QueueFilter =
    | 'all'
    | 'scheduled'
    | 'planned'
    | 'drafts'
    | 'attention'
    | 'published'
    | 'cancelled'

export type QueueViewMode = 'posts' | 'channels'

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
    readonly published: number
    /** Never part of `all`: cancelled work left the queue. */
    readonly cancelled: number
}

function rowCount(items: readonly QueuePublication[], view: QueueViewMode): number {
    return view === 'channels' ? items.length : new Set(items.map(item => item.postId)).size
}

// Group before filtering: if one channel failed, the whole post belongs in
// Needs attention, even when another channel already published.
const priority = { attention: 0, planned: 1, day: 2, drafts: 3, published: 4, cancelled: 5 }

function rowsFor(items: readonly QueuePublication[], view: QueueViewMode, now?: number): PostRow[] {
    if (view === 'channels') return rowsByChannel(items)
    return rowsByPost(items).map(post => {
        if (post.publications.length === 1) return post
        // Day and state groups already have their leading channel first.
        const publications =
            now === undefined
                ? post.publications
                : [...post.publications].sort((a, b) => {
                      const order = priority[itemSection(a, now)] - priority[itemSection(b, now)]
                      if (order !== 0) return order
                      if (a.state === 'published' || a.state === 'cancelled')
                          return (deliveredAt(b) ?? 0) - (deliveredAt(a) ?? 0)
                      return (a.scheduledAt ?? Infinity) - (b.scheduledAt ?? Infinity)
                  })
        const lead = publications[0]!
        return { ...post, lead, publications, time: deliveredAt(lead) }
    })
}

export function groupQueueForView(
    items: readonly QueuePublication[],
    now: number,
    timeZone: string | undefined,
    view: QueueViewMode
): QueueGroups {
    if (view === 'channels') return groupQueue(items, now, timeZone)
    const posts = rowsFor(items, view, now)
    const byId = new Map(posts.map(post => [post.postId, post.publications]))
    const groups = groupQueue(
        posts.map(post => post.lead),
        now,
        timeZone
    )
    const expand = (leads: readonly QueuePublication[]) =>
        leads.flatMap(item => byId.get(item.postId)!)
    return {
        attention: expand(groups.attention),
        days: groups.days.map(day => ({ ...day, items: expand(day.items) })),
        planned: expand(groups.planned),
        drafts: expand(groups.drafts),
        published: expand(groups.published),
        cancelled: expand(groups.cancelled),
    }
}

export function scheduledCount(groups: QueueGroups, view: QueueViewMode = 'posts'): number {
    return groups.days.reduce((total, day) => total + rowCount(day.items, view), 0)
}

/** Live counts for the filter tabs, from the same groups the list shows. */
export function queueFilterCounts(
    groups: QueueGroups,
    view: QueueViewMode = 'posts'
): QueueFilterCounts {
    const scheduled = scheduledCount(groups, view)
    const published = rowCount(groups.published, view)
    return {
        all:
            rowCount(groups.attention, view) +
            scheduled +
            rowCount(groups.planned, view) +
            rowCount(groups.drafts, view) +
            published,
        scheduled,
        planned: rowCount(groups.planned, view),
        drafts: rowCount(groups.drafts, view),
        attention: rowCount(groups.attention, view),
        published,
        cancelled: rowCount(groups.cancelled, view),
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
        case 'published':
            return { ...noGroups, published: groups.published }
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
export function flattenQueue(
    groups: QueueGroups,
    filter: QueueFilter,
    view: QueueViewMode = 'posts'
): readonly QueueRow[] {
    const visible = filterGroups(groups, filter)
    const rows: QueueRow[] = []
    const pushSection = (section: QueueSectionId, items: readonly QueuePublication[]) => {
        if (items.length === 0) return
        rows.push({ kind: 'header', key: `header:${section}`, section })
        for (const post of rowsFor(items, view)) {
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
        for (const post of rowsFor(day.items, view)) {
            rows.push({ kind: 'post', key: `post:${post.key}`, section: 'day', post })
        }
    }
    pushSection('planned', visible.planned)
    pushSection('drafts', visible.drafts)
    pushSection('published', visible.published)
    pushSection('cancelled', visible.cancelled)
    return rows
}

function itemSection(item: QueuePublication, now: number): QueueSectionId | 'day' {
    if (item.state === 'published') return 'published'
    if (item.state === 'cancelled') return 'cancelled'
    if (item.state === 'planned') return 'planned'
    if (needsAttention(item, now)) return 'attention'
    if (item.state === 'draft' || item.scheduledAt === null) return 'drafts'
    return 'day'
}

function matchesTab(section: QueueSectionId | 'day', filter: QueueFilter): boolean {
    switch (filter) {
        case 'all':
            return section !== 'cancelled'
        case 'scheduled':
            return section === 'day'
        case 'planned':
            return section === 'planned'
        case 'drafts':
            return section === 'drafts'
        case 'attention':
            return section === 'attention'
        case 'published':
            return section === 'published'
        case 'cancelled':
            return section === 'cancelled'
    }
}

/**
 * Flat list preserving the server's explicit sort order (e.g. recently edited,
 * newest first) without re-sorting into day headings.
 */
export function flattenSortedQueue(
    items: readonly QueuePublication[],
    filter: QueueFilter,
    view: QueueViewMode,
    now: number
): readonly QueueRow[] {
    const rows = rowsFor(items, view, now)
    return rows
        .filter(post => matchesTab(itemSection(post.lead, now), filter))
        .map(post => {
            const section = itemSection(post.lead, now)
            return { kind: 'post', key: `post:${post.key}`, section, post }
        })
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
