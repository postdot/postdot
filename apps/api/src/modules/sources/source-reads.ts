import type { SourceRead } from '@postdot/core'
import type { OutsideSight } from '@postdot/core/bot-conversation'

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
    /** What was read elsewhere, for the person to see: a few, each with a short passage. */
    readonly seen?: readonly OutsideSight[]
}

export const nothingRead: OutsideReads = { elsewhere: false, sources: [] }

/** The most references kept for one turn. All its sources stay, whatever the number of pages. */
const pagesKept = 16

const sightsKept = 3
const passageKept = 200
const cut = (text: string, length: number) => {
    const line = text.replace(/\s+/gu, ' ').trim()
    return line.length > length ? `${line.slice(0, length - 1).trimEnd()}…` : line
}
/** What is worth keeping of something read elsewhere, and no more. */
export const sightOf = (sight: OutsideSight): OutsideSight => ({
    ...sight,
    name: cut(sight.name, 120),
    where: cut(sight.where, 120),
    passage: sight.passage === null ? null : cut(sight.passage, passageKept),
    url:
        sight.url !== null && /^https?:\/\//u.test(sight.url) && sight.url.length <= 2_048
            ? sight.url
            : null,
})
const isSight = (value: unknown): value is OutsideSight =>
    isRecord(value) &&
    (value.kind === 'comment' || value.kind === 'page') &&
    ['name', 'where'].every(key => typeof value[key] === 'string') &&
    ['passage', 'url', 'publicationId'].every(
        key => value[key] === null || typeof value[key] === 'string'
    )
/** The newest ones, each once. */
const sights = (list: readonly OutsideSight[]) =>
    [
        ...new Map(
            list.map(item => [JSON.stringify([item.kind, item.url, item.name, item.passage]), item])
        ).values(),
    ].slice(-sightsKept)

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
            return {
                elsewhere: value.elsewhere === true,
                sources: value.sources,
                ...(Array.isArray(value.seen) && value.seen.length > 0
                    ? { seen: value.seen.filter(isSight) }
                    : {}),
            }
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
    const seen = sights([...(before.seen ?? []), ...(more.seen ?? [])])
    return {
        elsewhere: before.elsewhere || more.elsewhere,
        sources: [...reads.values()],
        ...(seen.length > 0 ? { seen } : {}),
    }
}

/** What is stored of a turn: what was opened first, and at least one page of each source. */
export function encodeOutsideReads(reads: OutsideReads): string {
    const parts = new Set<string>()
    const ordered = reads.sources.toSorted((a, b) => Number(b.opened) - Number(a.opened))
    return JSON.stringify({
        elsewhere: reads.elsewhere,
        ...(reads.seen === undefined ? {} : { seen: reads.seen }),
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
