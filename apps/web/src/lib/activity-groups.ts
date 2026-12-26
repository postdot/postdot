import type { ProjectActivityEntry } from '@/lib/api'
import { toDateKey } from '@/lib/publication-calendar'

/** Work on one post in one sitting reads as one thing done, not as one line per channel. */
const SITTING = 30 * 60_000

export interface ActivityGroup {
    readonly id: string
    readonly entries: readonly ProjectActivityEntry[]
}
export interface ActivityDay {
    readonly day: string
    readonly groups: readonly ActivityGroup[]
}

/** Entries come newest first; days and groups keep that order. */
export function groupActivity(
    entries: readonly ProjectActivityEntry[],
    timeZone: string
): ActivityDay[] {
    const days: { day: string; groups: { id: string; entries: ProjectActivityEntry[] }[] }[] = []
    for (const entry of entries) {
        const day = toDateKey(new Date(entry.createdAt), timeZone)
        let current = days.at(-1)
        if (current?.day !== day) {
            current = { day, groups: [] }
            days.push(current)
        }
        const group = current.groups.at(-1)
        const last = group?.entries.at(-1)
        if (
            group !== undefined &&
            last !== undefined &&
            entry.postId !== null &&
            last.postId === entry.postId &&
            last.actorId === entry.actorId &&
            last.via?.name === entry.via?.name &&
            last.createdAt - entry.createdAt <= SITTING
        )
            group.entries.push(entry)
        else current.groups.push({ id: entry.id, entries: [entry] })
    }
    return days
}

export interface ActivityLine {
    readonly text: string
    readonly details: readonly string[]
    readonly channels: readonly string[]
}

/** The same step on several channels is one line naming them, in the order it happened. */
export function mergeActivityLines(
    steps: readonly { text: string; details: readonly string[]; channel: string | null }[]
): ActivityLine[] {
    const lines = new Map<
        string,
        { text: string; details: readonly string[]; channels: string[] }
    >()
    for (const { text, details, channel } of steps) {
        const key = JSON.stringify([text, details])
        const line = lines.get(key) ?? { text, details, channels: [] }
        if (channel !== null && !line.channels.includes(channel)) line.channels.push(channel)
        lines.set(key, line)
    }
    return [...lines.values()]
}
