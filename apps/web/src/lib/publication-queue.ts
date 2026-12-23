import type { PublicationSummary } from '@/lib/api'
import { getZonedDateTimeParts } from '@/lib/date-time'
import { orderPostPublications } from '@/lib/publication-order'

export type QueueFilter =
    | 'all'
    | 'attention'
    | 'draft'
    | 'planned'
    | 'scheduled'
    | 'published'
    | 'cancelled'
    | 'manual'
    /** The trash (ADR-107): deleted posts, listed by their own view rather than as channels. */
    | 'deleted'
export type PublicationQueueSort =
    | 'queue'
    | 'updated_desc'
    | 'updated_asc'
    | 'created_desc'
    | 'created_asc'
    | 'scheduled_desc'
    | 'scheduled_asc'

/**
 * Where Reschedule opens: the time the selection starts at (PUB-07). Opening on today when the
 * posts had different times moved them to today for whoever only meant to change the hour.
 */
export function firstScheduledAt(
    publications: readonly Pick<PublicationSummary, 'scheduledAt'>[]
): number | null {
    const times = publications.flatMap(({ scheduledAt }) => scheduledAt ?? [])
    return times.length === 0 ? null : Math.min(...times)
}

export function defaultPublicationQueueSort(filter: QueueFilter): PublicationQueueSort {
    if (filter === 'draft') return 'updated_desc'
    // History reads newest first.
    if (filter === 'published') return 'scheduled_desc'
    if (filter === 'cancelled') return 'updated_desc'
    return 'queue'
}

export function filterQueuePublications(
    publications: readonly PublicationSummary[],
    duePublicationIds: ReadonlySet<string>,
    filter: QueueFilter
) {
    // Posts in the trash never come with the queue's channels.
    if (filter === 'deleted') return []
    // Cancelled work is history: it leaves the active queue and stays under its own filter.
    if (filter === 'cancelled') {
        return publications.filter(publication => publication.state === 'cancelled')
    }
    const active = publications.filter(publication => publication.state !== 'cancelled')
    if (filter === 'all') return active
    if (filter === 'attention') {
        return active.filter(
            publication =>
                duePublicationIds.has(publication.id) ||
                publication.state === 'failed' ||
                publication.state === 'ambiguous' ||
                publication.draftReviewState === 'review_required'
        )
    }
    if (
        filter === 'draft' ||
        filter === 'planned' ||
        filter === 'scheduled' ||
        filter === 'published'
    ) {
        return active.filter(publication => publication.state === filter)
    }
    return active.filter(publication => publication.deliveryMode === 'manual')
}

export function prioritizeQueuePublications(
    publications: readonly PublicationSummary[],
    duePublicationIds: ReadonlySet<string>
) {
    function priority(publication: PublicationSummary) {
        if (
            duePublicationIds.has(publication.id) ||
            publication.state === 'failed' ||
            publication.state === 'ambiguous' ||
            publication.draftReviewState === 'review_required'
        ) {
            return 0
        }
        if (
            publication.state === 'scheduled' ||
            publication.state === 'ready' ||
            publication.state === 'publishing'
        ) {
            return 1
        }
        if (publication.state === 'draft') return 2
        return 3
    }

    return [...publications].sort((left, right) => priority(left) - priority(right))
}

export function isQueueFilter(value: string): value is QueueFilter {
    return (
        value === 'all' ||
        value === 'attention' ||
        value === 'draft' ||
        value === 'planned' ||
        value === 'scheduled' ||
        value === 'published' ||
        value === 'cancelled' ||
        value === 'manual' ||
        value === 'deleted'
    )
}

export function isPublicationQueueSort(value: string): value is PublicationQueueSort {
    return (
        value === 'queue' ||
        value === 'updated_desc' ||
        value === 'updated_asc' ||
        value === 'created_desc' ||
        value === 'created_asc' ||
        value === 'scheduled_desc' ||
        value === 'scheduled_asc'
    )
}

export function filterQueueByTags(
    publications: readonly PublicationSummary[],
    selectedTagIds: readonly string[]
) {
    if (selectedTagIds.length === 0) return publications

    return publications.filter(publication => {
        const publicationTagIds = new Set(publication.tagIds)
        return selectedTagIds.every(tagId => publicationTagIds.has(tagId))
    })
}

/**
 * Groups only the supplied results, preserving first occurrence of each post. Within a
 * post, publications follow the lead order (slot, project channel order, creation), so
 * the row's lead channel is the same on every load instead of following the order the
 * list happened to arrive in.
 */
export function groupQueuePublicationsByPost(
    publications: readonly PublicationSummary[],
    channelOrder: ReadonlyMap<string, number> = new Map()
) {
    const groups = new Map<string, { postId: string; publications: PublicationSummary[] }>()
    for (const publication of publications) {
        let group = groups.get(publication.postId)
        if (group === undefined) {
            group = { postId: publication.postId, publications: [] }
            groups.set(publication.postId, group)
        }
        group.publications.push(publication)
    }
    return [...groups.values()].map(group => ({
        ...group,
        publications: orderPostPublications(group.publications, channelOrder),
    }))
}

export type AgendaSectionId =
    | 'attention'
    | 'today'
    | 'tomorrow'
    | 'week'
    | 'later'
    | 'unscheduled'
    | 'published'
    | 'cancelled'
    | 'yesterday'
    | 'earlier'
    | 'all'

export interface AgendaItem {
    readonly key: string
    readonly postId: string
    readonly publications: readonly PublicationSummary[]
    /** When the item happens: its next delivery, or when it went out. */
    readonly time: number | null
    readonly attention: boolean
    /**
     * The author's own unfinished composer draft (PUB-10): the autosave is a server
     * draft like any other, so the queue shows it in Drafts instead of hiding it in
     * the composer. It has no publications yet; opening it returns to the composer.
     */
    readonly composerDraft?: {
        readonly id: string
        readonly projectId: string
        readonly updatedAt: number
        readonly title: string
        readonly excerpt: string | null
        readonly channelIds: readonly string[]
        readonly hasMedia: boolean
    }
}

export function isEditSort(sort: PublicationQueueSort) {
    return sort.startsWith('updated') || sort.startsWith('created')
}

function needsAttention(publication: PublicationSummary, due: ReadonlySet<string>) {
    return (
        due.has(publication.id) ||
        publication.state === 'failed' ||
        publication.state === 'ambiguous' ||
        publication.draftReviewState === 'review_required'
    )
}

/**
 * What a row leads with (audit Q2): the one state word a person reads in a list of posts,
 * most urgent first, so a post fanned out to four channels does not hide the one that failed
 * behind three that are fine. A by-channel row is a single publication and answers with it.
 */
export type QueueRowState = PublicationSummary['state'] | 'due' | 'review_required'

export function queueRowState(
    publications: readonly PublicationSummary[],
    due: ReadonlySet<string>
): QueueRowState | null {
    if (publications.length === 0) return null
    const has = (test: (publication: PublicationSummary) => boolean) => publications.some(test)
    if (has(publication => due.has(publication.id))) return 'due'
    if (has(publication => publication.state === 'failed')) return 'failed'
    if (has(publication => publication.state === 'ambiguous')) return 'ambiguous'
    if (has(publication => publication.draftReviewState === 'review_required'))
        return 'review_required'
    // A planned channel has to be confirmed before it can publish, so it outranks the channels
    // that are already decided: confirming one of four leaves the post Planned, under the tab
    // that lists the work somebody still has to confirm (QA N3).
    if (has(publication => publication.state === 'planned')) return 'planned'
    if (has(publication => publication.state === 'publishing')) return 'publishing'
    if (has(publication => publication.state === 'ready')) return 'ready'
    if (has(publication => publication.state === 'scheduled')) return 'scheduled'
    if (has(publication => publication.state === 'draft')) return 'draft'
    if (has(publication => publication.state === 'published')) return 'published'
    return 'cancelled'
}

export interface ConfirmedChannelProgress {
    /** Channels that no longer wait for a confirmation: planned is the only interim state. */
    readonly confirmed: number
    readonly total: number
}

/**
 * How much of a post is confirmed, counted over its channels: a post is Planned while any of
 * its channels still waits, so the count says what is left instead of a second state word.
 */
export function confirmedChannelProgress(
    publications: readonly Pick<PublicationSummary, 'state'>[]
): ConfirmedChannelProgress {
    return {
        confirmed: publications.filter(publication => publication.state !== 'planned').length,
        total: publications.length,
    }
}

/** Only a partly confirmed post states its progress; a whole one is simply Scheduled. */
export function showsConfirmProgress(progress: ConfirmedChannelProgress): boolean {
    return progress.confirmed > 0 && progress.confirmed < progress.total
}

export function deliveredAt(publication: PublicationSummary) {
    return publication.state === 'published'
        ? (publication.publishedAt ?? publication.scheduledAt)
        : publication.scheduledAt
}

/** Civil day number of a timestamp in the project time zone, for day arithmetic. */
function civilDay(timestamp: number, timeZone: string) {
    const parts = getZonedDateTimeParts(timestamp, timeZone)
    return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000)
}

/**
 * Queue as an agenda (UX-774): rows (a post, or one channel) grouped by when they happen.
 * Work needing a hand leads, then Today, Tomorrow, the rest of this week (Monday-first, as in
 * the calendar), Later, undated drafts, and history. A list made only of published work reads
 * back in time instead (Today, Yesterday, Earlier). Orders chosen by edit or creation date are
 * kept as one list.
 */
export function agendaSections(
    publications: readonly PublicationSummary[],
    view: 'posts' | 'queue',
    sort: PublicationQueueSort,
    due: ReadonlySet<string>,
    timeZone: string,
    now = Date.now(),
    composerDraft?: AgendaItem['composerDraft'],
    channelOrder: ReadonlyMap<string, number> = new Map()
): { readonly id: AgendaSectionId; readonly items: readonly AgendaItem[] }[] {
    const groups =
        view === 'posts'
            ? groupQueuePublicationsByPost(publications, channelOrder)
            : publications.map(publication => ({
                  postId: publication.postId,
                  publications: [publication],
              }))
    const items: AgendaItem[] = groups.map(group => {
        const open = group.publications.filter(
            publication => publication.state !== 'published' && publication.state !== 'cancelled'
        )
        const times = (open.length > 0 ? open : group.publications)
            .map(deliveredAt)
            .filter((time): time is number => time !== null)
        return {
            key: view === 'posts' ? group.postId : group.publications[0]!.id,
            postId: group.postId,
            publications: group.publications,
            time:
                times.length === 0
                    ? null
                    : open.length > 0
                      ? Math.min(...times)
                      : Math.max(...times),
            attention: group.publications.some(publication => needsAttention(publication, due)),
        }
    })
    if (composerDraft !== undefined) {
        const composerItem: AgendaItem = {
            key: `composer-draft:${composerDraft.id}`,
            postId: composerDraft.id,
            publications: [],
            time: null,
            attention: false,
            composerDraft,
        }
        if (isEditSort(sort)) {
            const index = items.findIndex(item => {
                const lead = item.publications[0]
                const at =
                    lead === undefined
                        ? 0
                        : Number(lead.lastEditedAt ?? lead.updatedAt ?? lead.createdAt)
                return sort === 'updated_asc'
                    ? at > composerDraft.updatedAt
                    : at < composerDraft.updatedAt
            })
            if (index === -1) items.push(composerItem)
            else items.splice(index, 0, composerItem)
        } else {
            items.push(composerItem)
        }
    }
    // The order a person asked for (edited, created) is kept as one list.
    if (isEditSort(sort)) return items.length ? [{ id: 'all', items }] : []

    const finished = (item: AgendaItem, state: 'published' | 'cancelled') =>
        item.publications.every(
            publication =>
                publication.state === state ||
                (state === 'published' && publication.state === 'cancelled')
        ) && item.publications.some(publication => publication.state === state)
    const today = civilDay(now, timeZone)
    const history = items.length > 0 && items.every(item => finished(item, 'published'))
    // A list that is only work needing a hand (its own tab) needs no heading saying so.
    if (!history && items.every(item => item.attention)) return [{ id: 'all', items }]
    const byId = new Map<AgendaSectionId, AgendaItem[]>()
    for (const item of items) {
        let id: AgendaSectionId
        if (history) {
            const day = item.time === null ? today : civilDay(item.time, timeZone)
            id = day >= today ? 'today' : day === today - 1 ? 'yesterday' : 'earlier'
        } else if (item.attention) id = 'attention'
        else if (finished(item, 'cancelled')) id = 'cancelled'
        else if (finished(item, 'published')) id = 'published'
        else if (item.time === null) id = 'unscheduled'
        else {
            const day = civilDay(item.time, timeZone)
            // Monday-first weeks, as in the calendar.
            const weekEnd = today + (6 - ((today + 3) % 7))
            id =
                day <= today
                    ? 'today'
                    : day === today + 1
                      ? 'tomorrow'
                      : day <= weekEnd
                        ? 'week'
                        : 'later'
        }
        const list = byId.get(id) ?? []
        list.push(item)
        byId.set(id, list)
    }
    const order: AgendaSectionId[] = history
        ? ['today', 'yesterday', 'earlier']
        : sort === 'scheduled_desc'
          ? [
                'attention',
                'later',
                'week',
                'tomorrow',
                'today',
                'unscheduled',
                'published',
                'cancelled',
            ]
          : [
                'attention',
                'today',
                'tomorrow',
                'week',
                'later',
                'unscheduled',
                'published',
                'cancelled',
            ]
    const descending = history || sort === 'scheduled_desc'
    return order.flatMap(id => {
        const list = byId.get(id)
        if (!list) return []
        const sorted = [...list].sort((left, right) => {
            if (left.time === null || right.time === null) return 0
            const latestFirst = descending || id === 'published' || id === 'cancelled'
            return latestFirst ? right.time - left.time : left.time - right.time
        })
        return [{ id, items: sorted }]
    })
}
