export const channelSetNameMaxLength = 60
export const channelSetChannelLimit = 20
export const projectChannelSetLimit = 20

/** A named group of a project's channels the composer applies in one click. */
export interface ProjectChannelSet {
    readonly id: string
    readonly projectId: string
    readonly name: string
    /** The stored channel ids. A channel archived or unshared later keeps its id here. */
    readonly channelIds: string[]
    readonly createdBy: string | null
    readonly createdByName: string | null
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}

/** 1 to 60 characters, trimmed; the name is what the composer chip shows. */
export function checkChannelSetName(value: string) {
    const name = value.trim()
    if (name.length === 0) return { ok: false, problem: 'empty' } as const
    if ([...name].length > channelSetNameMaxLength)
        return { ok: false, problem: 'too_long' } as const
    return { ok: true, name } as const
}

/** The stored ids, deduplicated and in a stable order. */
export function normalizeChannelSetChannelIds(channelIds: readonly string[]): string[] {
    return [...new Set(channelIds)].sort()
}
