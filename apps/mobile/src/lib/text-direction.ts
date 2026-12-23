// Script names in the range tables below are proper nouns cspell does not know.
// cspell:ignore Adlam Buhid Halfwidth Hanunoo Mandaic Sinhala Tagbanwa Thaana
/**
 * The writing direction of user-written content, from its own first strong
 * character (Unicode first-strong rules, the native equivalent of the
 * Studio's `dir="auto"`): Latin post text in an Arabic interface stays
 * left-to-right, and Arabic text in an English interface stays
 * right-to-left. Digits and punctuation are weak and are skipped; text with
 * no strong character at all returns null, and the caller keeps the
 * interface alignment.
 *
 * The ranges are literal code-point blocks instead of Unicode property
 * escapes, which Hermes does not reliably provide.
 */
export type ContentDirection = 'ltr' | 'rtl'

const weakDigitRanges: readonly (readonly [number, number])[] = [
    [0x0030, 0x0039], // ASCII digits
    [0x0660, 0x0669], // Arabic-Indic digits
    [0x06f0, 0x06f9], // Extended Arabic-Indic digits
]

const rtlRanges: readonly (readonly [number, number])[] = [
    [0x0590, 0x05ff], // Hebrew
    [0x0600, 0x06ff], // Arabic
    [0x0700, 0x074f], // Syriac
    [0x0750, 0x077f], // Arabic Supplement
    [0x0780, 0x07bf], // Thaana
    [0x07c0, 0x07ff], // Nko
    [0x0800, 0x083f], // Samaritan
    [0x0840, 0x085f], // Mandaic
    [0x08a0, 0x08ff], // Arabic Extended-A
    [0xfb1d, 0xfb4f], // Hebrew presentation forms
    [0xfb50, 0xfdff], // Arabic presentation forms-A
    [0xfe70, 0xfeff], // Arabic presentation forms-B
    [0x1e900, 0x1e95f], // Adlam
]

const ltrRanges: readonly (readonly [number, number])[] = [
    [0x0041, 0x005a], // Latin capitals
    [0x0061, 0x007a], // Latin small
    [0x00aa, 0x00aa],
    [0x00ba, 0x00ba],
    [0x00c0, 0x00d6], // Latin-1 letters (multiplication sign excluded)
    [0x00d8, 0x00f6],
    [0x00f8, 0x024f], // Latin Extended-A/B and IPA
    [0x0370, 0x03ff], // Greek
    [0x0400, 0x052f], // Cyrillic
    [0x0530, 0x058f], // Armenian
    [0x0900, 0x097f], // Devanagari
    [0x0980, 0x09ff], // Bengali
    [0x0a00, 0x0a7f], // Gurmukhi
    [0x0a80, 0x0aff], // Gujarati
    [0x0b00, 0x0b7f], // Oriya
    [0x0b80, 0x0bff], // Tamil
    [0x0c00, 0x0c7f], // Telugu
    [0x0c80, 0x0cff], // Kannada
    [0x0d00, 0x0d7f], // Malayalam
    [0x0d80, 0x0dff], // Sinhala
    [0x0e00, 0x0e7f], // Thai
    [0x0e80, 0x0eff], // Lao
    [0x1000, 0x109f], // Myanmar
    [0x10a0, 0x10ff], // Georgian
    [0x1200, 0x137f], // Ethiopic
    [0x13a0, 0x13ff], // Cherokee
    [0x1400, 0x167f], // Canadian Aboriginal
    [0x1700, 0x171f], // Tagalog
    [0x1720, 0x173f], // Hanunoo
    [0x1740, 0x175f], // Buhid
    [0x1760, 0x177f], // Tagbanwa
    [0x1780, 0x17ff], // Khmer
    [0x1800, 0x18af], // Mongolian
    [0x1e00, 0x1eff], // Latin Extended Additional
    [0x1f00, 0x1fff], // Greek Extended
    [0x3040, 0x309f], // Hiragana
    [0x30a0, 0x30ff], // Katakana
    [0x31f0, 0x31ff], // Katakana Phonetic Extensions
    [0x3400, 0x4dbf], // CJK Extension A
    [0x4e00, 0x9fff], // CJK Unified Ideographs
    [0xa000, 0xa48f], // Yi
    [0xa640, 0xa69f], // Cyrillic Extended-B
    [0xa720, 0xa7ff], // Latin Extended-D
    [0xab30, 0xab6f], // Latin Extended-E
    [0xac00, 0xd7af], // Hangul Syllables
    [0xf900, 0xfaff], // CJK Compatibility Ideographs
    [0xff66, 0xff9d], // Halfwidth Katakana
    [0x20000, 0x2a6df], // CJK Extension B
]

function inRanges(codePoint: number, ranges: readonly (readonly [number, number])[]): boolean {
    for (const [start, end] of ranges) {
        if (codePoint >= start && codePoint <= end) return true
    }
    return false
}

/** The direction of the first strong character, or null when there is none. */
export function contentDirection(text: string | null | undefined): ContentDirection | null {
    if (text === null || text === undefined) return null
    for (const character of text) {
        const codePoint = character.codePointAt(0) ?? 0
        if (inRanges(codePoint, weakDigitRanges)) continue
        if (inRanges(codePoint, rtlRanges)) return 'rtl'
        if (inRanges(codePoint, ltrRanges)) return 'ltr'
    }
    return null
}

export interface ContentTextStyle {
    readonly writingDirection: ContentDirection
    /** From the start of the direction below: Android mirrors left and right under it. */
    readonly textAlign: 'auto'
    /**
     * Yoga layout direction for the node itself. Android ignores
     * `writingDirection` and lays text out from Gravity.START, which is
     * the right edge inside an RTL interface, so the node's own direction
     * has to carry the content direction there (verified on device).
     */
    readonly direction: ContentDirection
}

/**
 * The style a user-content Text or TextInput carries so its own direction
 * wins over the interface locale, or undefined when the text has no strong
 * character and the interface alignment should stand.
 */
export function contentTextStyle(text: string | null | undefined): ContentTextStyle | undefined {
    const direction = contentDirection(text)
    if (direction === null) return undefined
    return {
        writingDirection: direction,
        textAlign: 'auto',
        direction,
    }
}
