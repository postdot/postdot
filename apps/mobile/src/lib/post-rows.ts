import type { QueuePublication } from './queue'
import { needsAttention } from './queue'

/** One post in a list, with the channels of it that belong there. */
export interface PostRow {
    readonly key: string
    readonly postId: string
    readonly lead: QueuePublication
    readonly publications: readonly QueuePublication[]
    /** The first moment one of these channels goes out, or went out. */
    readonly time: number | null
}

function timeOf(item: QueuePublication): number | null {
    return item.publishedAt ?? item.scheduledAt
}

/** Studio shows a post once with its channels; a phone has even less room to repeat it. */
export function rowsByPost(items: readonly QueuePublication[]): PostRow[] {
    const byPost = new Map<string, QueuePublication[]>()
    for (const item of items) {
        const list = byPost.get(item.postId)
        if (list === undefined) byPost.set(item.postId, [item])
        else list.push(item)
    }
    return [...byPost].map(([postId, publications]) => {
        const lead = publications[0]!
        return {
            key: `${postId}:${lead.id}`,
            postId,
            lead,
            publications,
            time: publications.reduce<number | null>((first, item) => {
                const time = timeOf(item)
                return time === null || (first !== null && first <= time) ? first : time
            }, null),
        }
    })
}

/** One row per channel publication, for the Per channel view. */
export function rowsByChannel(items: readonly QueuePublication[]): PostRow[] {
    return items.map(item => ({
        key: item.id,
        postId: item.postId,
        lead: item,
        publications: [item],
        time: timeOf(item),
    }))
}

export interface HomePlan {
    readonly troubled: readonly QueuePublication[]
    readonly late: readonly QueuePublication[]
    readonly next: readonly QueuePublication[]
    readonly drafts: readonly QueuePublication[]
    /** What went out or goes out in the week shown, by the key of its day. */
    readonly week: readonly QueuePublication[]
}

export interface HomeSections {
    readonly attention: readonly PostRow[]
    readonly next: readonly PostRow[]
    readonly drafts: readonly PostRow[]
}

export function homeSections(plan: HomePlan, now: number): HomeSections {
    const attention = [...plan.troubled, ...plan.late, ...plan.next, ...plan.drafts].filter(
        (item, index, all) =>
            needsAttention(item, now) && all.findIndex(other => other.id === item.id) === index
    )
    const waiting = new Set(attention.map(item => item.id))
    const rest = (items: readonly QueuePublication[]) =>
        rowsByPost(items.filter(item => !waiting.has(item.id)))
    return {
        attention: rowsByPost(attention),
        next: rest(
            plan.next.filter(({ state }) => ['scheduled', 'planned', 'ready'].includes(state))
        ),
        drafts: rest(plan.drafts),
    }
}

/** The posts of each day, as many as they are and on which channels. */
export function daysOfWeek(
    items: readonly QueuePublication[],
    dayOf: (timestamp: number) => string
): ReadonlyMap<string, { readonly posts: number; readonly publications: QueuePublication[] }> {
    const days = new Map<string, QueuePublication[]>()
    for (const item of items) {
        const time = timeOf(item)
        if (time === null || item.state === 'cancelled') continue
        const key = dayOf(time)
        days.set(key, [...(days.get(key) ?? []), item])
    }
    return new Map(
        [...days].map(([key, publications]) => [
            key,
            { posts: new Set(publications.map(item => item.postId)).size, publications },
        ])
    )
}
