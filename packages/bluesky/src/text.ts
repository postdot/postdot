import { countGraphemes, foldText, type TextFold } from '@postdot/core'

import { BLUESKY_MAX_GRAPHEMES } from './contract'

/**
 * Bluesky counts graphemes: an emoji family is one character, whatever its code units.
 * The protocol also bounds the encoded text, which the profile's own schema enforces.
 */
export function countBlueskyGraphemes(text: string): number {
    return countGraphemes(text)
}

/**
 * Cuts the text where a Bluesky feed stops showing it. A Bluesky post never exceeds its
 * grapheme budget, so the fold sits on the limit itself.
 */
export function foldBlueskyText(text: string, limit: number = BLUESKY_MAX_GRAPHEMES): TextFold {
    return foldText(text, { count: countBlueskyGraphemes, unit: 'graphemes', limit })
}
