import { countGraphemes, foldText, type TextFold } from '@postdot/core'

import { MASTODON_DEFAULT_MAX_CHARACTERS } from './contract'

/**
 * Mastodon's own counting: every link counts 23 characters whatever its length, because the
 * server rewrites links before it measures the post. Everything else counts one per character.
 */
export const MASTODON_URL_CHARACTER_COUNT = 23

/** Links a Mastodon composer would shorten, in the order they appear. */
const mastodonUrlPattern = /https?:\/\/[^\s<>"']+/gu

export function countMastodonCharacters(text: string): number {
    let count = 0
    let cursor = 0

    for (const match of text.matchAll(mastodonUrlPattern)) {
        const index = match.index ?? 0
        count += countGraphemes(text.slice(cursor, index))
        count += MASTODON_URL_CHARACTER_COUNT
        cursor = index + match[0].length
    }

    return count + countGraphemes(text.slice(cursor))
}

/**
 * Cuts the text where a Mastodon timeline stops showing it. A server sets its own character
 * limit, so the caller passes the limit the instance advertised; the default is the one
 * Mastodon itself ships with.
 */
export function foldMastodonText(
    text: string,
    limit: number = MASTODON_DEFAULT_MAX_CHARACTERS
): TextFold {
    return foldText(text, { count: countMastodonCharacters, unit: 'graphemes', limit })
}
