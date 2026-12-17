import type { TextMeasure } from './text-fold'

/**
 * Splitting one text into a thread's messages.
 *
 * The person writing chooses the split; nothing here is applied silently. A part ends at a
 * sentence boundary when one fits, and at a word boundary when it does not, so the text reads
 * as written. A part never ends inside a word, which keeps URLs, mentions and hashtags whole,
 * and never ends past the destination's own limit in the destination's own unit.
 */

/** Sentences end where a terminator is followed by space or the end of the text. */
const spacingTerminators = '.!?…؟۔'
/** Scripts that end a sentence without a following space. */
const unspacedTerminators = '。！？｡'

/** What a sentence keeps before the space: closing quotes and brackets belong to it. */
const closingCharacters = '"\'”’»）)]｝】」』》'

/** Units the product itself reads as one token, so a cut never lands inside them. */
const protectedToken = /https?:\/\/\S+|www\.\S+|[@#][\p{L}\p{N}_]+/gu

/** Beyond this, a text is not a thread but a document, and the destination refuses it. */
export const DEFAULT_MAX_THREAD_PARTS = 24

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Scripts that break between characters rather than between words. */
function isUnspacedScript(grapheme: string): boolean {
    const code = grapheme.codePointAt(0) ?? 0
    return (
        (code >= 0x3040 && code <= 0x30ff) || // Hiragana, Katakana
        (code >= 0x3400 && code <= 0x4dbf) || // CJK extension A
        (code >= 0x4e00 && code <= 0x9fff) || // CJK unified ideographs
        (code >= 0xf900 && code <= 0xfaff) || // CJK compatibility ideographs
        (code >= 0xff01 && code <= 0xff9f) || // Full-width forms
        (code >= 0x1f300 && code <= 0x1faff) // Emoji, which stand on their own
    )
}

export interface ThreadSplitOptions {
    /** The destination's own counting and published limit. */
    readonly measure: TextMeasure
    /** How many messages the destination takes, the first one included. */
    readonly maxParts?: number
}

/**
 * The messages this text becomes, or null when it cannot be split honestly: it already fits,
 * one token is longer than the limit, or it needs more messages than the destination takes.
 */
export function splitThreadText(
    text: string,
    options: ThreadSplitOptions
): readonly string[] | null {
    const { measure } = options
    const maxParts = options.maxParts ?? DEFAULT_MAX_THREAD_PARTS
    const source = text.trim()
    if (source === '' || maxParts < 2) return null

    const whole = countOf(measure, source)
    if (whole === null || whole <= measure.limit) return null

    const parts: string[] = []
    let current = ''
    const fits = (value: string) => {
        const count = countOf(measure, value.trim())
        return count !== null && count <= measure.limit
    }
    // Greedy packing, one atom at a time: a part ends only between atoms, so no word,
    // address, mention or hashtag is ever cut.
    const pack = (atoms: readonly string[]): boolean => {
        for (const atom of atoms) {
            const candidate = current + atom
            if (fits(candidate)) {
                current = candidate
                continue
            }
            const kept = current.trim()
            if (kept === '') return false
            parts.push(kept)
            if (parts.length >= maxParts) return false
            current = atom
            if (!fits(atom)) return false
        }
        return true
    }

    for (const sentence of sentencesOf(source)) {
        // A sentence stays whole when it fits; otherwise its words are packed on their own.
        if (fits(current + sentence)) {
            current += sentence
            continue
        }
        if (fits(sentence)) {
            const kept = current.trim()
            if (kept !== '') {
                parts.push(kept)
                if (parts.length >= maxParts) return null
            }
            current = sentence
            continue
        }
        const kept = current.trim()
        if (kept !== '') {
            parts.push(kept)
            if (parts.length >= maxParts) return null
        }
        current = ''
        if (!pack(wordsOf(sentence))) return null
    }

    const last = current.trim()
    if (last !== '') parts.push(last)
    if (parts.length < 2 || parts.length > maxParts) return null
    return parts.every(part => fits(part)) ? parts : null
}

function countOf(measure: TextMeasure, text: string): number | null {
    const count = measure.count(text)
    if (count === null || Number.isNaN(count)) return null
    return count
}

/** The text cut after each sentence terminator, whitespace kept on the left of the next. */
function sentencesOf(text: string): readonly string[] {
    const sentences: string[] = []
    let start = 0
    for (let index = 0; index < text.length; index++) {
        const character = text[index]!
        const unspaced = unspacedTerminators.includes(character)
        if (!unspaced && !spacingTerminators.includes(character)) continue
        let end = index + 1
        // Closing quotes and brackets belong to the sentence they close.
        while (end < text.length && closingCharacters.includes(text[end]!)) end++
        // `3.14`, `example.com` and `v1.2` end no sentence: a space or the text's end does.
        if (!unspaced && end < text.length && !/\s/.test(text[end]!)) continue
        while (end < text.length && /\s/.test(text[end]!)) end++
        sentences.push(text.slice(start, end))
        start = end
        index = end - 1
    }
    if (start < text.length) sentences.push(text.slice(start))
    return sentences.filter(sentence => sentence !== '')
}

/**
 * One sentence as the units a split may cut between: a word with the space that follows it,
 * or one character of a script that breaks between characters.
 */
function wordsOf(sentence: string): readonly string[] {
    const words: string[] = []
    let cursor = 0
    for (const match of sentence.matchAll(protectedToken)) {
        words.push(...plainWords(sentence.slice(cursor, match.index)))
        // An address, mention or hashtag is one unit, however long it is; the space that
        // follows it belongs to the same unit, so joining the parts restores the text.
        const end = match.index + match[0].length
        const space = /^\s*/u.exec(sentence.slice(end))?.[0] ?? ''
        words.push(match[0] + space)
        cursor = end + space.length
    }
    words.push(...plainWords(sentence.slice(cursor)))
    return words
}

function plainWords(text: string): readonly string[] {
    const words: string[] = []
    for (const word of text.match(/\S+\s*/gu) ?? []) {
        let run = ''
        for (const { segment } of graphemeSegmenter.segment(word)) {
            if (!isUnspacedScript(segment)) {
                run += segment
                continue
            }
            if (run !== '') {
                words.push(run)
                run = ''
            }
            words.push(segment)
        }
        if (run !== '') words.push(run)
    }
    return words
}
