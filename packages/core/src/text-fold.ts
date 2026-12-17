import type { TextFieldCapability } from './channel-profile'

/**
 * How a destination counts and folds its own text. The number that matters is the
 * platform's, so a provider package declares the rule and this module only applies it.
 */
export const textCountUnits = ['graphemes', 'code_units', 'weighted'] as const

export type TextCountUnit = (typeof textCountUnits)[number]

/**
 * The grapheme segmenter, created lazily on first use behind a capability
 * check. Hermes (React Native) has no `Intl.Segmenter`, so constructing one
 * at module scope crashes every importer at load time; when it is missing a
 * small fallback splitter below takes over, so counting never throws.
 */
let cachedSegmenter: Intl.Segmenter | null | undefined

function graphemeSegmenter(): Intl.Segmenter | null {
    if (cachedSegmenter === undefined) {
        const Segmenter =
            typeof Intl !== 'undefined'
                ? (Intl as { readonly Segmenter?: typeof Intl.Segmenter }).Segmenter
                : undefined
        cachedSegmenter =
            typeof Segmenter === 'function'
                ? new Segmenter(undefined, { granularity: 'grapheme' })
                : null
    }
    return cachedSegmenter
}

/**
 * One text as the grapheme clusters a person counts: with `Intl.Segmenter`
 * where the runtime has it, otherwise the fallback splitter below, which
 * keeps emoji ZWJ sequences, flags, skin tones, keycaps and combining marks
 * together as one cluster each.
 */
export function segmentGraphemes(text: string): readonly string[] {
    const segmenter = graphemeSegmenter()
    if (segmenter !== null) {
        return Array.from(segmenter.segment(text), part => part.segment)
    }
    return fallbackGraphemes(text)
}

/**
 * The units a content schema's `maxLength` counts, which is what the publish validation
 * checks when a profile declares no grapheme rule of its own.
 */
export function countCodeUnits(text: string): number {
    return text.length
}

/** Characters as a person counts them: one emoji is one, however many code units it has. */
export function countGraphemes(text: string): number {
    return segmentGraphemes(text).length
}

export interface TextMeasure {
    /** The destination's own weight for the text; null when it cannot be measured. */
    readonly count: (text: string) => number | null
    /** The unit that count is expressed in. */
    readonly unit: TextCountUnit
    /** The destination's published maximum, in that unit. */
    readonly limit: number
}

export interface TextFold {
    /** The text the feed shows before it hides the rest. */
    readonly shown: string
    /** True when the feed hides part of the text behind its own expansion control. */
    readonly folded: boolean
    /** How much of the text the feed hides, in the measure's own unit. */
    readonly hidden: number
    readonly count: number
    readonly limit: number
    readonly unit: TextCountUnit
}

/**
 * The measure a channel's text field declares. A weighted rule without a matching counter
 * falls back to graphemes, so an unknown algorithm never invents a number.
 */
export function textMeasureFor(
    capability: Pick<
        TextFieldCapability,
        'maxGraphemes' | 'maxLength' | 'maxWeightedLength' | 'weightedLengthAlgorithm'
    >,
    weighted?: (text: string) => number | null
): TextMeasure | null {
    if (capability.maxWeightedLength !== undefined && weighted !== undefined) {
        return { count: weighted, unit: 'weighted', limit: capability.maxWeightedLength }
    }
    if (capability.maxGraphemes !== undefined) {
        return { count: countGraphemes, unit: 'graphemes', limit: capability.maxGraphemes }
    }
    // A schema's maxLength counts code units, so a profile that declares only that is
    // measured the way its publish validation measures it.
    if (capability.maxLength !== undefined && capability.maxLength !== null) {
        return { count: countCodeUnits, unit: 'code_units', limit: capability.maxLength }
    }
    return null
}

/**
 * Cuts the text exactly where the destination stops showing it.
 *
 * `foldAt` is where the feed hides the rest, in the measure's own unit: the platform's own
 * fold point when it has one, otherwise the limit, since nothing beyond the limit publishes.
 * A weighted count is not proportional to the number of characters, so the cut walks the
 * grapheme boundaries and keeps the longest prefix the destination still counts within the
 * fold. It stops as soon as the budget is exhausted, which keeps a long text cheap to fold.
 */
export function foldText(
    text: string,
    measure: TextMeasure,
    foldAt: number = measure.limit
): TextFold {
    const whole = measure.count(text) ?? countGraphemes(text)
    if (Number.isNaN(whole) || whole <= foldAt) {
        return {
            shown: text,
            folded: false,
            hidden: 0,
            count: whole,
            limit: measure.limit,
            unit: measure.unit,
        }
    }

    let shown = ''
    let count = 0
    for (const segment of segmentGraphemes(text)) {
        const candidate = shown + segment
        const next = measure.count(candidate) ?? countGraphemes(candidate)
        if (Number.isNaN(next) || next > foldAt) break
        shown = candidate
        count = next
    }

    return {
        shown,
        folded: shown.length < text.length,
        hidden: Math.max(whole - count, 0),
        count: whole,
        limit: measure.limit,
        unit: measure.unit,
    }
}

/**
 * A small grapheme approximation for runtimes without `Intl.Segmenter`
 * (Hermes in React Native). It follows the breaks that matter for counting
 * and folding ordinary text: combining marks and variation selectors extend
 * the previous cluster, an emoji modifier or a keycap joins its base, a ZWJ
 * sequence and a regional-indicator pair stay together, CRLF is one cluster,
 * and Hangul jamo sequences stay joined. Everything else breaks between
 * code points. It never throws.
 */
const combiningMarkRanges: readonly (readonly [number, number])[] = [
    [0x0300, 0x036f],
    [0x0483, 0x0489],
    [0x0591, 0x05bd],
    [0x05bf, 0x05bf],
    [0x05c1, 0x05c2],
    [0x05c4, 0x05c7],
    [0x0610, 0x061a],
    [0x064b, 0x065f],
    [0x0670, 0x0670],
    [0x06d6, 0x06dc],
    [0x06df, 0x06e4],
    [0x06e7, 0x06e8],
    [0x06ea, 0x06ed],
    [0x0711, 0x0711],
    [0x0730, 0x074a],
    [0x07a6, 0x07b0],
    [0x07eb, 0x07f3],
    [0x0816, 0x082d],
    [0x0859, 0x085b],
    [0x08e3, 0x0902],
    [0x093a, 0x093c],
    [0x0941, 0x0948],
    [0x094d, 0x094d],
    [0x0951, 0x0957],
    [0x0962, 0x0963],
    [0x0981, 0x0981],
    [0x09bc, 0x09bc],
    [0x09c1, 0x09c4],
    [0x09cd, 0x09cd],
    [0x09e2, 0x09e3],
    [0x0a01, 0x0a02],
    [0x0a3c, 0x0a3c],
    [0x0a41, 0x0a42],
    [0x0a47, 0x0a48],
    [0x0a4b, 0x0a4d],
    [0x0a51, 0x0a51],
    [0x0a70, 0x0a71],
    [0x0a75, 0x0a75],
    [0x0a81, 0x0a82],
    [0x0abc, 0x0abc],
    [0x0ac1, 0x0ac5],
    [0x0ac7, 0x0ac8],
    [0x0acd, 0x0acd],
    [0x0ae2, 0x0ae3],
    [0x0b01, 0x0b01],
    [0x0b3c, 0x0b3c],
    [0x0b3f, 0x0b3f],
    [0x0b41, 0x0b44],
    [0x0b4d, 0x0b4d],
    [0x0b56, 0x0b56],
    [0x0b62, 0x0b63],
    [0x0b82, 0x0b82],
    [0x0bc0, 0x0bc0],
    [0x0bcd, 0x0bcd],
    [0x0c3e, 0x0c40],
    [0x0c46, 0x0c48],
    [0x0c4a, 0x0c4d],
    [0x0c55, 0x0c56],
    [0x0c62, 0x0c63],
    [0x0c81, 0x0c81],
    [0x0cbc, 0x0cbc],
    [0x0cbf, 0x0cbf],
    [0x0cc6, 0x0cc6],
    [0x0ccc, 0x0ccd],
    [0x0ce2, 0x0ce3],
    [0x0d41, 0x0d44],
    [0x0d4d, 0x0d4d],
    [0x0d62, 0x0d63],
    [0x0dca, 0x0dca],
    [0x0dd2, 0x0dd4],
    [0x0dd6, 0x0dd6],
    [0x0e31, 0x0e31],
    [0x0e34, 0x0e3a],
    [0x0e47, 0x0e4e],
    [0x0eb1, 0x0eb1],
    [0x0eb4, 0x0eb9],
    [0x0ebb, 0x0ebc],
    [0x0ec8, 0x0ecd],
    [0x0f18, 0x0f19],
    [0x0f35, 0x0f35],
    [0x0f37, 0x0f37],
    [0x0f39, 0x0f39],
    [0x0f71, 0x0f7e],
    [0x0f80, 0x0f84],
    [0x0f86, 0x0f87],
    [0x0f8d, 0x0f97],
    [0x0f99, 0x0fbc],
    [0x0fc6, 0x0fc6],
    [0x102d, 0x1030],
    [0x1032, 0x1037],
    [0x1039, 0x103a],
    [0x103d, 0x103e],
    [0x1058, 0x1059],
    [0x105e, 0x1060],
    [0x1071, 0x1074],
    [0x1082, 0x1082],
    [0x1085, 0x1086],
    [0x108d, 0x108d],
    [0x109d, 0x109d],
    [0x135d, 0x135f],
    [0x1712, 0x1714],
    [0x1732, 0x1734],
    [0x1752, 0x1753],
    [0x1772, 0x1773],
    [0x17b4, 0x17b5],
    [0x17b7, 0x17bd],
    [0x17c6, 0x17c6],
    [0x17c9, 0x17d3],
    [0x17dd, 0x17dd],
    [0x180b, 0x180e],
    [0x18a9, 0x18a9],
    [0x1920, 0x1922],
    [0x1927, 0x1928],
    [0x1932, 0x1932],
    [0x1939, 0x193b],
    [0x1a17, 0x1a18],
    [0x1a1b, 0x1a1b],
    [0x1a56, 0x1a56],
    [0x1a58, 0x1a5e],
    [0x1a60, 0x1a60],
    [0x1a62, 0x1a65],
    [0x1a6b, 0x1a72],
    [0x1a80, 0x1a80],
    [0x1a82, 0x1a82],
    [0x1a84, 0x1a84],
    [0x1a86, 0x1a86],
    [0x1a88, 0x1a88],
    [0x1a8b, 0x1a8b],
    [0x1a92, 0x1a92],
    [0x1a94, 0x1a94],
    [0x1a99, 0x1a99],
    [0x1b00, 0x1b03],
    [0x1b34, 0x1b34],
    [0x1b36, 0x1b3a],
    [0x1b3c, 0x1b3c],
    [0x1b42, 0x1b42],
    [0x1b6b, 0x1b73],
    [0x1b80, 0x1b81],
    [0x1ba2, 0x1ba5],
    [0x1ba8, 0x1ba9],
    [0x1bab, 0x1bad],
    [0x1be6, 0x1be6],
    [0x1be8, 0x1be9],
    [0x1bed, 0x1bed],
    [0x1bef, 0x1bf1],
    [0x1c2c, 0x1c33],
    [0x1c36, 0x1c37],
    [0x1cd0, 0x1cd2],
    [0x1cd4, 0x1ce0],
    [0x1ce2, 0x1ce8],
    [0x1ced, 0x1ced],
    [0x1cf4, 0x1cf4],
    [0x1cf8, 0x1cf9],
    [0x1dc0, 0x1df5],
    [0x1dfc, 0x1dff],
    [0x200c, 0x200d],
    [0x20d0, 0x20f0],
    [0x2cef, 0x2cf1],
    [0x2d7f, 0x2d7f],
    [0x2de0, 0x2dff],
    [0x302a, 0x302d],
    [0x3099, 0x309a],
    [0xa66f, 0xa672],
    [0xa674, 0xa67d],
    [0xa69e, 0xa69f],
    [0xa6f0, 0xa6f1],
    [0xa802, 0xa802],
    [0xa806, 0xa806],
    [0xa80b, 0xa80b],
    [0xa825, 0xa826],
    [0xa8c4, 0xa8c4],
    [0xa8e0, 0xa8f1],
    [0xa926, 0xa92d],
    [0xa947, 0xa951],
    [0xa980, 0xa982],
    [0xa9b3, 0xa9b3],
    [0xa9b6, 0xa9b9],
    [0xa9bc, 0xa9bc],
    [0xa9e5, 0xa9e5],
    [0xaa29, 0xaa2e],
    [0xaa31, 0xaa32],
    [0xaa35, 0xaa36],
    [0xaa43, 0xaa43],
    [0xaa4c, 0xaa4c],
    [0xaa7c, 0xaa7c],
    [0xaab0, 0xaab0],
    [0xaab2, 0xaab4],
    [0xaab7, 0xaab8],
    [0xaabe, 0xaabf],
    [0xaac1, 0xaac1],
    [0xaaec, 0xaaed],
    [0xaaf6, 0xaaf6],
    [0xabe5, 0xabe5],
    [0xabe8, 0xabe8],
    [0xabed, 0xabed],
    [0xfb1e, 0xfb1e],
    [0xfe00, 0xfe0f],
    [0xfe20, 0xfe2f],
    [0x101fd, 0x101fd],
    [0x102e0, 0x102e0],
    [0x10376, 0x1037a],
    [0x10a01, 0x10a03],
    [0x10a05, 0x10a06],
    [0x10a0c, 0x10a0f],
    [0x10a38, 0x10a3a],
    [0x10a3f, 0x10a3f],
    [0x10ae5, 0x10ae6],
    [0x11001, 0x11001],
    [0x11038, 0x11046],
    [0x1107f, 0x11081],
    [0x110b3, 0x110b6],
    [0x110b9, 0x110ba],
    [0x11100, 0x11102],
    [0x11127, 0x1112b],
    [0x1112d, 0x11134],
    [0x11173, 0x11173],
    [0x11180, 0x11181],
    [0x111b6, 0x111be],
    [0x111ca, 0x111cc],
    [0x1122f, 0x11231],
    [0x11234, 0x11234],
    [0x11236, 0x11237],
    [0x112df, 0x112df],
    [0x112e3, 0x112ea],
    [0x11300, 0x11301],
    [0x1133c, 0x1133c],
    [0x11340, 0x11340],
    [0x11366, 0x1136c],
    [0x11370, 0x11374],
    [0x11438, 0x1143f],
    [0x11442, 0x11444],
    [0x11446, 0x11446],
    [0x114b3, 0x114b8],
    [0x114ba, 0x114ba],
    [0x114bf, 0x114c0],
    [0x114c2, 0x114c3],
    [0x115b2, 0x115b5],
    [0x115bc, 0x115bd],
    [0x115bf, 0x115c0],
    [0x115dc, 0x115dd],
    [0x11633, 0x1163a],
    [0x1163d, 0x1163d],
    [0x1163f, 0x11640],
    [0x116ab, 0x116ab],
    [0x116ad, 0x116ad],
    [0x116b0, 0x116b5],
    [0x116b7, 0x116b7],
    [0x1171d, 0x1171f],
    [0x11722, 0x11725],
    [0x11727, 0x1172b],
    [0x11c30, 0x11c36],
    [0x11c38, 0x11c3d],
    [0x11c3f, 0x11c3f],
    [0x11c92, 0x11ca7],
    [0x11caa, 0x11cb0],
    [0x11cb2, 0x11cb3],
    [0x11cb5, 0x11cb6],
    [0x16af0, 0x16af4],
    [0x16b30, 0x16b36],
    [0x16f8f, 0x16f92],
    [0x1bc9d, 0x1bc9e],
    [0x1bca0, 0x1bcad],
    [0x1d167, 0x1d169],
    [0x1d173, 0x1d182],
    [0x1d185, 0x1d18b],
    [0x1d1aa, 0x1d1ad],
    [0x1d242, 0x1d244],
    [0x1da00, 0x1da36],
    [0x1da3b, 0x1da6c],
    [0x1da75, 0x1da75],
    [0x1da84, 0x1da84],
    [0x1da9b, 0x1da9f],
    [0x1daa1, 0x1daaf],
    [0x1e000, 0x1e006],
    [0x1e008, 0x1e018],
    [0x1e01b, 0x1e021],
    [0x1e023, 0x1e024],
    [0x1e026, 0x1e02a],
    [0x1e130, 0x1e136],
    [0x1e2ae, 0x1e2ae],
    [0xe0100, 0xe01ef],
]

function isCombiningMark(code: number): boolean {
    for (const [lo, hi] of combiningMarkRanges) {
        if (code < lo) return false
        if (code <= hi) return true
    }
    return false
}

function isEmojiModifier(code: number): boolean {
    return code >= 0x1f3fb && code <= 0x1f3ff
}

function isTagCharacter(code: number): boolean {
    return code >= 0xe0020 && code <= 0xe007f
}

function isRegionalIndicator(code: number): boolean {
    return code >= 0x1f1e6 && code <= 0x1f1ff
}

function isHangulL(code: number): boolean {
    return (code >= 0x1100 && code <= 0x115f) || (code >= 0xa960 && code <= 0xa97c)
}

function isHangulV(code: number): boolean {
    return (code >= 0x1160 && code <= 0x11a7) || (code >= 0xd7b0 && code <= 0xd7c6)
}

function isHangulT(code: number): boolean {
    return (code >= 0x11a8 && code <= 0x11ff) || (code >= 0xd7fb && code <= 0xd7ff)
}

function isHangulLv(code: number): boolean {
    return code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28 === 0
}

function isHangulLvt(code: number): boolean {
    return code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28 !== 0
}

/** The pictographic ranges an emoji ZWJ sequence is built from. */
function isPictographic(code: number): boolean {
    return (
        (code >= 0x1f000 && code <= 0x1faff) ||
        (code >= 0x2600 && code <= 0x27bf) ||
        (code >= 0x2194 && code <= 0x2199) ||
        (code >= 0x21a9 && code <= 0x21aa) ||
        (code >= 0x231a && code <= 0x231b) ||
        (code >= 0x23e9 && code <= 0x23f3) ||
        (code >= 0x23f8 && code <= 0x23fa) ||
        (code >= 0x25aa && code <= 0x25ab) ||
        (code >= 0x25fb && code <= 0x25fe) ||
        (code >= 0x2934 && code <= 0x2935) ||
        (code >= 0x2b05 && code <= 0x2b07) ||
        (code >= 0x2b1b && code <= 0x2b1c) ||
        code === 0x203c ||
        code === 0x2049 ||
        code === 0x2122 ||
        code === 0x2139 ||
        code === 0x24c2 ||
        code === 0x25b6 ||
        code === 0x25c0 ||
        code === 0x2b50 ||
        code === 0x2b55 ||
        code === 0x3030 ||
        code === 0x303d ||
        code === 0x3297 ||
        code === 0x3299
    )
}

function fallbackGraphemes(text: string): readonly string[] {
    const clusters: string[] = []
    let previous = -1
    let beforeZwj = -1
    let lastBase = -1
    let regionalCount = 0
    for (const character of text) {
        const code = character.codePointAt(0) ?? 0
        const joins =
            clusters.length > 0 &&
            (code === 0x0a && previous === 0x0d // CRLF stays together
                ? true
                : previous === 0x200d && isPictographic(beforeZwj)
                  ? true // an emoji ZWJ sequence stays together
                  : code === 0x200d ||
                    (isCombiningMark(code) && code !== 0x200c) ||
                    isEmojiModifier(code) ||
                    isTagCharacter(code) ||
                    (isRegionalIndicator(code) && regionalCount % 2 === 1) ||
                    (isHangulV(code) &&
                        (isHangulL(previous) ||
                            isHangulV(previous) ||
                            isHangulLv(previous) ||
                            isHangulLvt(previous))) ||
                    (isHangulT(code) &&
                        (isHangulV(previous) ||
                            isHangulT(previous) ||
                            isHangulLv(previous) ||
                            isHangulLvt(previous))))
        if (joins) {
            clusters[clusters.length - 1] += character
            if (isRegionalIndicator(code)) regionalCount += 1
            else if (!isCombiningMark(code) && code !== 0x200d) regionalCount = 0
        } else {
            clusters.push(character)
            regionalCount = isRegionalIndicator(code) ? 1 : 0
        }
        if (code === 0x200d) beforeZwj = lastBase
        else if (!isCombiningMark(code) && !isEmojiModifier(code) && !isTagCharacter(code)) {
            lastBase = code
        }
        previous = code
    }
    return clusters
}
