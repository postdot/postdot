/**
 * Mention autocomplete logic shared by the composer editors. Pure functions:
 * the textarea and the rich editor both detect the query the same way and
 * insert the same handle format.
 */

export interface MentionQuery {
    /** Offset of the `@` that opened the mention inside the scanned text. */
    readonly start: number
    readonly query: string
}

/**
 * The trailing `@query` at the caret, when it can become a mention: at least
 * two handle characters, an optional `@host` part for fediverse handles, and
 * no word character before the `@` (an email address never opens a mention).
 */
const mentionTrigger = /@([A-Za-z0-9_.+-]{2,}(?:@[A-Za-z0-9_.+-]+)*)$/

export function detectMentionQuery(textBeforeCaret: string): MentionQuery | null {
    const match = mentionTrigger.exec(textBeforeCaret)
    if (match === null || match.index === undefined) return null
    const before = textBeforeCaret[match.index - 1]
    if (before !== undefined && /[A-Za-z0-9_.+-]/.test(before)) return null
    return { start: match.index, query: match[1] ?? '' }
}

/**
 * The text a picked suggestion inserts: the provider handle with its leading
 * `@` and one trailing space, so typing continues after the mention. Mastodon
 * handles already carry the remote host (`user@host`), Bluesky handles are
 * the full domain, so both go in unchanged.
 */
export function formatMentionInsertion(handle: string): string {
    const cleaned = handle.trim().replace(/^@+/, '')
    return cleaned.length === 0 ? '' : `@${cleaned} `
}

/** Replaces the `@query` range in a plain text value and places the caret after it. */
export function replaceMentionRange(
    value: string,
    start: number,
    end: number,
    insertion: string
): { readonly value: string; readonly caret: number } {
    const next = value.slice(0, start) + insertion + value.slice(end)
    return { value: next, caret: start + insertion.length }
}

export type MentionKeyAction = 'next' | 'previous' | 'select' | 'dismiss' | null

/**
 * The key a suggestion list consumes while it is open. Everything else keeps
 * its normal editing behavior, so arrows and Enter edit text when no list is
 * open and Escape always stays available to the editor itself.
 */
export function mentionKeyAction(
    key: string,
    open: boolean,
    suggestionCount: number
): MentionKeyAction {
    if (!open) return null
    // Escape closes the list even when it holds no suggestion.
    if (key === 'Escape') return 'dismiss'
    if (suggestionCount === 0) return null
    if (key === 'ArrowDown') return 'next'
    if (key === 'ArrowUp') return 'previous'
    if (key === 'Enter') return 'select'
    return null
}

/** Cycles the active suggestion, wrapping at both ends. */
export function cycleMentionIndex(
    activeIndex: number,
    suggestionCount: number,
    direction: 'next' | 'previous'
): number {
    if (suggestionCount === 0) return 0
    const delta = direction === 'next' ? 1 : -1
    return (activeIndex + delta + suggestionCount) % suggestionCount
}
