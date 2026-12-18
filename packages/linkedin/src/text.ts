import { countGraphemes, foldText, type TextFold } from '@postdot/core'

/** The longest commentary LinkedIn accepts on a member or organization post. */
export const LINKEDIN_MAX_COMMENTARY_LENGTH = 3_000

/**
 * LinkedIn's feed shows about three lines of a post before it hides the rest behind
 * "…see more", roughly 210 characters at a feed column width.
 */
export const LINKEDIN_FEED_FOLD_GRAPHEMES = 210

export function countLinkedInText(text: string): number {
    return countGraphemes(text)
}

/** Cuts the commentary where LinkedIn's feed folds it, not where its limit refuses it. */
export function foldLinkedInText(
    text: string,
    limit: number = LINKEDIN_MAX_COMMENTARY_LENGTH
): TextFold {
    return foldText(
        text,
        { count: countLinkedInText, unit: 'graphemes', limit },
        LINKEDIN_FEED_FOLD_GRAPHEMES
    )
}
