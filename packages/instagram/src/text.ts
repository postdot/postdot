import { countGraphemes, foldText, type TextFold } from '@postdot/core'

import { INSTAGRAM_MAX_CAPTION_LENGTH } from './publisher'

/**
 * An Instagram feed shows about two lines of a caption before it folds it behind its own
 * expansion control, roughly 125 characters.
 */
export const INSTAGRAM_CAPTION_FOLD_GRAPHEMES = 125

export function countInstagramCaption(text: string): number {
    return countGraphemes(text)
}

/** Cuts the caption where an Instagram feed folds it, not where the caption limit refuses it. */
export function foldInstagramCaption(
    text: string,
    limit: number = INSTAGRAM_MAX_CAPTION_LENGTH
): TextFold {
    return foldText(
        text,
        { count: countInstagramCaption, unit: 'graphemes', limit },
        INSTAGRAM_CAPTION_FOLD_GRAPHEMES
    )
}
