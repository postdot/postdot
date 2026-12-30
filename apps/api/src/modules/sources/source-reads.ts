import type { SourceRead } from '@postdot/core'

import { isRecord } from '../assistant/tool-support'

/**
 * What a conversation read outside, kept as references (ADR-119). What a bot may do afterwards is
 * decided from this and from what the sources are when it acts, so a source that is no longer
 * "ours" counts again at once.
 */
export interface OutsideReads {
    /** Something else than a project source: a page, a comment, a tab, or nobody knows what. */
    readonly elsewhere: boolean
    readonly sources: readonly SourceRead[]
}

export const nothingRead: OutsideReads = { elsewhere: false, sources: [] }

/** The most references kept for one turn. All its sources stay, whatever the number of pages. */
const pagesKept = 16

const isRead = (value: unknown): value is SourceRead =>
    isRecord(value) &&
    ['projectId', 'sourceId', 'documentId', 'hash'].every(key => typeof value[key] === 'string') &&
    (value.place === undefined || typeof value.place === 'string') &&
    typeof value.offset === 'number' &&
    typeof value.length === 'number' &&
    typeof value.issues === 'boolean' &&
    typeof value.opened === 'boolean'

/** What a tool of the sources says it read; null when it does not say, which counts as anything. */
export function readSourceReads(details: unknown): readonly SourceRead[] | null {
    const value = isRecord(details) ? details.sourceReads : undefined
    return Array.isArray(value) && value.every(isRead) ? value : null
}

export function decodeOutsideReads(stored: string | null): OutsideReads {
    if (stored === null) return nothingRead
    try {
        const value: unknown = JSON.parse(stored)
        if (isRecord(value) && Array.isArray(value.sources) && value.sources.every(isRead))
            return { elsewhere: value.elsewhere === true, sources: value.sources }
    } catch {
        // Not ours to read: then it may be anything.
    }
    return { elsewhere: true, sources: [] }
}

const partOf = (read: SourceRead) =>
    `${read.projectId} ${read.sourceId} ${read.issues} ${read.place ?? ''}`
const keyOf = (read: SourceRead) => `${partOf(read)} ${read.documentId} ${read.offset}`

/** Both together, without saying twice the same thing. */
export function addReads(before: OutsideReads, more: OutsideReads): OutsideReads {
    const reads = new Map<string, SourceRead>()
    for (const read of [...before.sources, ...more.sources])
        reads.set(keyOf(read), {
            ...read,
            opened: read.opened || reads.get(keyOf(read))?.opened === true,
        })
    return { elsewhere: before.elsewhere || more.elsewhere, sources: [...reads.values()] }
}

/** What is stored of a turn: what was opened first, and at least one page of each source. */
export function encodeOutsideReads(reads: OutsideReads): string {
    const parts = new Set<string>()
    const ordered = reads.sources.toSorted((a, b) => Number(b.opened) - Number(a.opened))
    return JSON.stringify({
        elsewhere: reads.elsewhere,
        sources: ordered.filter((read, index) => {
            const first = !parts.has(partOf(read))
            parts.add(partOf(read))
            return first || index < pagesKept
        }),
    })
}

/** The sources among these reads, each once for a place, with its issues apart. */
export function readParts(reads: readonly SourceRead[]): readonly SourceRead[] {
    return [...new Map(reads.map(read => [partOf(read), read])).values()]
}
