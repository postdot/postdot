import type { ProjectTag } from '@postdot/client'

/** The tag lists a post's publications carry, as pure shaping for the sheet and composer. */

/** Tag names for one publication's ids, in catalog order; unknown ids are skipped. */
export function tagNamesFor(
    tagIds: readonly string[],
    catalog: readonly ProjectTag[]
): readonly string[] {
    const wanted = new Set(tagIds)
    return catalog.filter(tag => wanted.has(tag.id)).map(tag => tag.name)
}

/** The tags every listed publication carries (the shared set a joint edit starts from). */
export function sharedPublicationTags(sets: readonly (readonly string[])[]): readonly string[] {
    const first = sets[0]
    if (first === undefined) return []
    return first.filter(id => sets.every(tags => tags.includes(id)))
}

/** A shared edit changes common assignments without erasing a channel's own tags. */
export function changeSharedPublicationTags(
    current: readonly string[],
    before: readonly string[],
    next: readonly string[]
): readonly string[] {
    return [
        ...new Set([...current.filter(id => !before.includes(id) || next.includes(id)), ...next]),
    ]
}
