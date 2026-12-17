import type { PublicationSummary } from '@/lib/api'

type OrderablePublication = Pick<
    PublicationSummary,
    'channelId' | 'createdAt' | 'id' | 'scheduledAt'
>

/** The project's channel order as the person sees it everywhere else: the order channels are listed in. */
export function channelOrderOf(
    channels: readonly { readonly id: string }[]
): ReadonlyMap<string, number> {
    return new Map(channels.map((channel, index) => [channel.id, index]))
}

/**
 * The order a post's publications lead with, wherever one of them stands for the post
 * (a calendar entry, the quick view it opens, a queue row).
 *
 * The earliest slot leads. Publications sharing a slot follow the project's channel
 * order, then their creation order, so the lead is the same on every load. Publication
 * ids are random: breaking the tie with them made a different channel lead the same
 * post from one load to the next.
 */
export function comparePublicationLeadOrder(
    left: OrderablePublication,
    right: OrderablePublication,
    channelOrder: ReadonlyMap<string, number>
): number {
    if (left.scheduledAt !== right.scheduledAt) {
        if (left.scheduledAt === null) return 1
        if (right.scheduledAt === null) return -1
        return left.scheduledAt - right.scheduledAt
    }
    const leftChannel = channelOrder.get(left.channelId) ?? Number.MAX_SAFE_INTEGER
    const rightChannel = channelOrder.get(right.channelId) ?? Number.MAX_SAFE_INTEGER
    if (leftChannel !== rightChannel) return leftChannel - rightChannel
    const createdDifference = (left.createdAt ?? 0) - (right.createdAt ?? 0)
    if (createdDifference !== 0) return createdDifference
    return left.id.localeCompare(right.id)
}

/** A post's publications in lead order, without mutating the input. */
export function orderPostPublications<T extends OrderablePublication>(
    publications: readonly T[],
    channelOrder: ReadonlyMap<string, number>
): T[] {
    return [...publications].sort((left, right) =>
        comparePublicationLeadOrder(left, right, channelOrder)
    )
}
