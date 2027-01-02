import { stripSourcePageMarkers } from '@postdot/core'

const PAGE_MARKER_LINE = /<!-- page \d+ -->\n?/g

export interface SourceDocumentSlice {
    readonly before: string
    readonly passage: string
    readonly after: string
}

function mapOffsetThroughRemovals(
    rawOffset: number,
    removals: readonly (readonly [start: number, end: number])[]
): number {
    let shift = 0
    for (const [start, end] of removals) {
        if (rawOffset <= start) break
        if (rawOffset < end) return start - shift
        shift += end - start
    }
    return rawOffset - shift
}

/**
 * Strips internal PDF page markers from a source body and maps a raw server
 * `(offset, length)` span into the cleaned string without splitting markers.
 */
export function prepareSourceDocument(
    rawBody: string,
    offset?: number,
    length?: number
):
    | { readonly body: string; readonly slice: null }
    | { readonly body: string; readonly slice: SourceDocumentSlice } {
    const body = stripSourcePageMarkers(rawBody)
    if (
        offset === undefined ||
        length === undefined ||
        length <= 0 ||
        offset < 0 ||
        offset >= rawBody.length
    ) {
        return { body, slice: null }
    }
    const removals: [number, number][] = []
    for (const match of rawBody.matchAll(PAGE_MARKER_LINE)) {
        removals.push([match.index, match.index + match[0].length])
    }
    const start = mapOffsetThroughRemovals(offset, removals)
    const end = mapOffsetThroughRemovals(Math.min(rawBody.length, offset + length), removals)
    if (end <= start) return { body, slice: null }
    return {
        body,
        slice: {
            before: body.slice(0, start),
            passage: body.slice(start, end),
            after: body.slice(end),
        },
    }
}
