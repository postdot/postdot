import type { DotLine } from '@postdot/core/bot-conversation'

/**
 * The window of a long conversation: only the lines near the screen are drawn,
 * and the rest is held by spacers as tall as the lines they replace. A line's
 * height is measured when it is drawn and remembered; until then an estimate
 * stands in, sized by what the line holds. The estimate only has to keep the
 * scroll bar honest within an overscan: the line being read is kept in place
 * by its own position, never by these numbers.
 */

/** The gap the list puts between one line and the next (`gap-3`). */
export const lineGapPx = 12

/** A day heading over a line: its text, its padding, and the gaps around it. */
const dayPx = 42

/** How tall a line is guessed before it has been drawn once. */
export function estimateLineHeight(line: DotLine, newDay: boolean): number {
    let height: number
    if (line.block) {
        height = ['post-preview', 'publication-list', 'media-picture', 'image-design'].includes(
            line.block.kind
        )
            ? 300
            : ['versions', 'method', 'performance-chart'].includes(line.block.kind)
              ? 220
              : 180
    } else if (line.kind === 'card') {
        height = 210
    } else if (line.kind === 'did') {
        height = 22
    } else if (line.kind === 'notice') {
        height = Math.ceil(Math.max(1, line.text.length) / 56) * 20 + 8
    } else {
        // Said lines wrap in a column of about 34rem: roughly 54 characters a row.
        height = Math.ceil(Math.max(1, line.text.length) / 54) * 22 + 36
    }
    return height + lineGapPx + (newDay ? dayPx : 0)
}

/** The top of each line within the list, from the heights of the lines before it. */
export function prefixOffsets(heights: readonly number[]): number[] {
    const offsets = Array.from({ length: heights.length }, () => 0)
    let at = 0
    for (let index = 0; index < heights.length; index++) {
        offsets[index] = at
        at += heights[index]!
    }
    return offsets
}

/** Indexes into the lines (end exclusive) that cover a stretch of the list. */
export interface LineRange {
    readonly start: number
    readonly end: number
}

/** The lines covering from `top - overscan` to `top + viewport + overscan`. */
export function windowRange(
    offsets: readonly number[],
    heights: readonly number[],
    top: number,
    viewport: number,
    overscan: number
): LineRange {
    const from = Math.max(0, top - overscan)
    const to = top + viewport + overscan
    let start = offsets.findIndex((offset, index) => offset + heights[index]! > from)
    if (start === -1) start = Math.max(0, offsets.length - 1)
    let end = offsets.findIndex(offset => offset >= to)
    if (end === -1) end = offsets.length
    if (end <= start) end = Math.min(offsets.length, start + 1)
    return { start, end }
}

/** Sorts ranges and joins the ones that touch, so drawn stretches stay drawn stretches. */
export function mergeRanges(ranges: readonly LineRange[]): LineRange[] {
    const sorted = [...ranges].sort((a, b) => a.start - b.start)
    const merged: LineRange[] = []
    for (const range of sorted) {
        const last = merged.at(-1)
        if (last !== undefined && range.start <= last.end)
            merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) }
        else merged.push(range)
    }
    return merged
}
