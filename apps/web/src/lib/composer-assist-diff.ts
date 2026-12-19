/**
 * Word-level diff between the original text and a proposal, for the proposal card.
 * The card shows one text where deletions are struck through and insertions underlined,
 * so the person reads a single passage instead of comparing two boxes.
 */

export type ComposerAssistDiffSegmentType = 'same' | 'insert' | 'delete'

export interface ComposerAssistDiffSegment {
    type: ComposerAssistDiffSegmentType
    text: string
}

/** Above this many tokens on either side the table gets too big: fall back to a whole replace. */
const TOKEN_CAP = 600

/** Split into words and the whitespace between them, keeping both. */
function tokenize(text: string): string[] {
    return text.split(/(\s+)/u).filter(token => token.length > 0)
}

function pushSegment(
    segments: ComposerAssistDiffSegment[],
    type: ComposerAssistDiffSegmentType,
    text: string
) {
    if (text.length === 0) return
    const last = segments[segments.length - 1]
    if (last !== undefined && last.type === type) {
        last.text += text
    } else {
        segments.push({ type, text })
    }
}

/**
 * The segments of a word-level diff from original to proposed. Concatenating the 'same'
 * and 'delete' segments gives the original, 'same' and 'insert' gives the proposed text.
 */
export function composerAssistDiff(
    original: string,
    proposed: string
): ComposerAssistDiffSegment[] {
    if (original === proposed) {
        return original.length > 0 ? [{ type: 'same', text: original }] : []
    }
    const originalTokens = tokenize(original)
    const proposedTokens = tokenize(proposed)
    if (originalTokens.length > TOKEN_CAP || proposedTokens.length > TOKEN_CAP) {
        const segments: ComposerAssistDiffSegment[] = []
        pushSegment(segments, 'delete', original)
        pushSegment(segments, 'insert', proposed)
        return segments
    }

    // Longest common subsequence table over tokens, then walk it back into segments.
    const rows = originalTokens.length
    const cols = proposedTokens.length
    // The extra row and column hold the empty suffixes. TOKEN_CAP bounds
    // every score to 600, so each table entry fits in 16 bits.
    const stride = cols + 1
    const table = new Uint16Array((rows + 1) * stride)
    const score = (row: number, col: number) => table[row * stride + col]!
    for (let row = rows - 1; row >= 0; row--) {
        for (let col = cols - 1; col >= 0; col--) {
            table[row * stride + col] =
                originalTokens[row] === proposedTokens[col]
                    ? score(row + 1, col + 1) + 1
                    : Math.max(score(row + 1, col), score(row, col + 1))
        }
    }

    const segments: ComposerAssistDiffSegment[] = []
    let row = 0
    let col = 0
    while (row < rows && col < cols) {
        if (originalTokens[row] === proposedTokens[col]) {
            pushSegment(segments, 'same', originalTokens[row]!)
            row++
            col++
        } else if (score(row + 1, col) >= score(row, col + 1)) {
            pushSegment(segments, 'delete', originalTokens[row]!)
            row++
        } else {
            pushSegment(segments, 'insert', proposedTokens[col]!)
            col++
        }
    }
    while (row < rows) {
        pushSegment(segments, 'delete', originalTokens[row]!)
        row++
    }
    while (col < cols) {
        pushSegment(segments, 'insert', proposedTokens[col]!)
        col++
    }
    return segments
}

const whitespaceAtEnd = /\s$/u
const whitespaceAtStart = /^\s/u

/**
 * The segments as they are shown, not as they are applied. A deleted word and its
 * replacement are alternatives for the same place, and the one space between them
 * belongs to the text after the change, so in the raw segments the pair touches
 * ("DraftImproved"). Showing a space between a touching delete/insert pair keeps
 * the words apart; the accepted text never comes from these segments, so what a
 * person accepts is still the proposal word for word.
 */
export function composerAssistDisplaySegments(
    segments: readonly ComposerAssistDiffSegment[]
): ComposerAssistDiffSegment[] {
    const display: ComposerAssistDiffSegment[] = []
    for (const segment of segments) {
        const previous = display[display.length - 1]
        const touchesChange =
            previous !== undefined &&
            ((previous.type === 'delete' && segment.type === 'insert') ||
                (previous.type === 'insert' && segment.type === 'delete'))
        if (
            touchesChange &&
            !whitespaceAtEnd.test(previous.text) &&
            !whitespaceAtStart.test(segment.text)
        ) {
            display.push({ type: 'same', text: ' ' })
        }
        display.push({ ...segment })
    }
    return display
}
