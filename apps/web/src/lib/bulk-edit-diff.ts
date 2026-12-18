import type { PublicationSummary } from './api'

/** A tag or channel a bulk edit can add or remove, by its shown name. */
export interface BulkEditTarget {
    readonly id: string
    readonly name: string
}

export interface BulkEditSelection {
    readonly addTagIds: ReadonlySet<string>
    readonly removeTagIds: ReadonlySet<string>
    readonly addChannelIds: ReadonlySet<string>
    readonly removeChannelIds: ReadonlySet<string>
    /** Whether the chosen time shift is part of this edit. */
    readonly shifts: boolean
}

/**
 * What one post takes from the edit. A chosen tag a post already carries on every live
 * publication is not a change to that post; naming it as one would promise work nothing did
 * (QA 0.8.0 P5).
 */
export interface BulkEditPostDiff {
    readonly postId: string
    readonly addedTags: readonly string[]
    readonly removedTags: readonly string[]
    readonly addedChannels: readonly string[]
    readonly removedChannels: readonly string[]
    readonly shifts: boolean
    /** Chosen tags every live publication of this post already carries. */
    readonly alreadyTagged: readonly string[]
    /** Chosen tags no live publication of this post carries, so there is nothing to remove. */
    readonly notTagged: readonly string[]
    /** Chosen channels this post already publishes to. */
    readonly alreadyOnChannels: readonly string[]
    /** Chosen channels this post does not publish to, so there is nothing to remove. */
    readonly notOnChannels: readonly string[]
    /** False when nothing on this post would move, however many boxes were ticked. */
    readonly changes: boolean
}

/**
 * The diff the bulk-edit dialog lists, one entry per selected post: what it takes, and what
 * it already has. Publications of one post move together, so a tag counts as present only
 * when every live publication of the post carries it — the same rule the server applies.
 */
export function bulkEditPostDiffs({
    publications,
    selection,
    tags,
    channels,
}: {
    readonly publications: readonly PublicationSummary[]
    readonly selection: BulkEditSelection
    readonly tags: readonly BulkEditTarget[]
    readonly channels: readonly BulkEditTarget[]
}): BulkEditPostDiff[] {
    const byPost = new Map<string, PublicationSummary[]>()
    for (const publication of publications) {
        const group = byPost.get(publication.postId) ?? []
        group.push(publication)
        byPost.set(publication.postId, group)
    }

    const chosenTags = (ids: ReadonlySet<string>) => tags.filter(tag => ids.has(tag.id))
    const chosenChannels = (ids: ReadonlySet<string>) =>
        channels.filter(channel => ids.has(channel.id))
    const tagsToAdd = chosenTags(selection.addTagIds)
    const tagsToRemove = chosenTags(selection.removeTagIds)
    const channelsToAdd = chosenChannels(selection.addChannelIds)
    const channelsToRemove = chosenChannels(selection.removeChannelIds)

    return [...byPost.entries()].map(([postId, members]) => {
        // Cancelled publications are behind this edit: they neither take a tag nor hold one.
        const live = members.filter(member => member.state !== 'cancelled')
        const liveTags = live.map(member => member.tagIds)
        // A tag is already on the post only when every live publication carries it: a post
        // is one item in the queue, so one publication without the tag still takes the add.
        const alreadyCarriesTag = (tagId: string) =>
            liveTags.length > 0 && liveTags.every(ids => ids.includes(tagId))
        // Removal is the other way round: one publication carrying the tag is work to do.
        const carriesTagSomewhere = (tagId: string) => liveTags.some(ids => ids.includes(tagId))
        const carriesChannel = (channelId: string) =>
            live.some(member => member.channelId === channelId)

        const addedTags = tagsToAdd.filter(tag => !alreadyCarriesTag(tag.id)).map(tag => tag.name)
        const alreadyTagged = tagsToAdd
            .filter(tag => alreadyCarriesTag(tag.id))
            .map(tag => tag.name)
        const removedTags = tagsToRemove
            .filter(tag => carriesTagSomewhere(tag.id))
            .map(tag => tag.name)
        const notTagged = tagsToRemove
            .filter(tag => !carriesTagSomewhere(tag.id))
            .map(tag => tag.name)
        const addedChannels = channelsToAdd
            .filter(channel => !carriesChannel(channel.id))
            .map(channel => channel.name)
        const alreadyOnChannels = channelsToAdd
            .filter(channel => carriesChannel(channel.id))
            .map(channel => channel.name)
        const removedChannels = channelsToRemove
            .filter(channel => carriesChannel(channel.id))
            .map(channel => channel.name)
        const notOnChannels = channelsToRemove
            .filter(channel => !carriesChannel(channel.id))
            .map(channel => channel.name)

        return {
            postId,
            addedTags,
            removedTags,
            addedChannels,
            removedChannels,
            shifts: selection.shifts,
            alreadyTagged,
            notTagged,
            alreadyOnChannels,
            notOnChannels,
            changes:
                selection.shifts ||
                addedTags.length > 0 ||
                removedTags.length > 0 ||
                addedChannels.length > 0 ||
                removedChannels.length > 0,
        }
    })
}

/** How many per-post lines the dialog shows before it counts the rest as "and N more". */
export const BULK_EDIT_VISIBLE_POSTS = 5

/**
 * The lines the dialog lists: the posts that change first, then the ones the edit leaves
 * alone, cut to what a reader scans without scrolling. The count of what is not shown is
 * the rest, so the list never claims to be complete when it is not.
 */
export function bulkEditDiffPreview<T extends { readonly changes: boolean }>(
    diffs: readonly T[],
    visible = BULK_EDIT_VISIBLE_POSTS
): { readonly shown: readonly T[]; readonly hidden: number } {
    const ordered = [...diffs].sort((left, right) => Number(right.changes) - Number(left.changes))
    return { shown: ordered.slice(0, visible), hidden: Math.max(0, ordered.length - visible) }
}
