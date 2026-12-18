import type { ProjectChannelSet } from '@postdot/client'

/** The channel ids one tap on a named set selects from the channels on offer. */
export function channelIdsForSet(
    set: ProjectChannelSet,
    availableIds: Iterable<string>
): readonly string[] {
    const available = new Set(availableIds)
    const seen = new Set<string>()
    const selected: string[] = []
    for (const channelId of set.activeChannelIds) {
        if (!available.has(channelId) || seen.has(channelId)) continue
        seen.add(channelId)
        selected.push(channelId)
    }
    return selected
}
