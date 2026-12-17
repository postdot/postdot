import type { TextFieldCapability } from './channel-profile'

/**
 * How a destination counts and folds its own text. The number that matters is the
 * platform's, so a provider package declares the rule and this module only applies it.
 */
export const textCountUnits = ['graphemes', 'code_units', 'weighted'] as const

export type TextCountUnit = (typeof textCountUnits)[number]

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * The units a content schema's `maxLength` counts, which is what the publish validation
 * checks when a profile declares no grapheme rule of its own.
 */
export function countCodeUnits(text: string): number {
    return text.length
}

/** Characters as a person counts them: one emoji is one, however many code units it has. */
export function countGraphemes(text: string): number {
    let count = 0
    const segments = graphemeSegmenter.segment(text)[Symbol.iterator]()
    while (!segments.next().done) count += 1
    return count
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
    for (const segment of graphemeSegmenter.segment(text)) {
        const candidate = shown + segment.segment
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
