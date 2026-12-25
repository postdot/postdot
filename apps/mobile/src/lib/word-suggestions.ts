import {
    detectMentionQuery,
    formatMentionInsertion,
    replaceMentionRange,
    type MentionQuery,
} from '@postdot/core'

/** One emoji a channel's server draws where a post says `:shortcode:`. */
export interface ServerEmoji {
    readonly shortcode: string
    readonly staticImageUrl: string
    readonly category: string | null
}

export interface ServerEmojiSet {
    readonly channelId: string
    /** The server's host, which names the set. */
    readonly instance: string
    readonly emojis: readonly ServerEmoji[]
}

export interface SuggestedAccount {
    readonly id: string
    readonly handle: string
    readonly displayName: string
    readonly avatarUrl: string | null
}

/** What the word under the caret asks for. */
export type WordQuery =
    | (MentionQuery & { readonly kind: 'account' })
    | (MentionQuery & { readonly kind: 'emoji' })

const emojiTrigger = /:([A-Za-z0-9_+-]{2,})$/

export function wordQueryAt(text: string, caret: number): WordQuery | null {
    const before = text.slice(0, caret)
    const mention = detectMentionQuery(before)
    if (mention !== null) return { kind: 'account', ...mention }
    const match = emojiTrigger.exec(before)
    // A time such as 10:30, or the end of another :shortcode:, opens nothing.
    if (match === null || /[A-Za-z0-9_+:-]/.test(before[match.index - 1] ?? '')) return null
    return { kind: 'emoji', start: match.index, query: match[1]! }
}

/** Emojis whose name starts with the words typed, then those that contain them. */
export function matchingEmojis(
    sets: readonly ServerEmojiSet[],
    query: string,
    limit: number
): readonly ServerEmoji[] {
    const needle = query.trim().toLowerCase()
    const known = new Map(
        sets.flatMap(({ emojis }) => emojis.map(emoji => [emoji.shortcode, emoji]))
    )
    const starts: ServerEmoji[] = []
    const contains: ServerEmoji[] = []
    for (const emoji of known.values()) {
        const at = emoji.shortcode.toLowerCase().indexOf(needle)
        if (at === 0) starts.push(emoji)
        else if (at > 0) contains.push(emoji)
    }
    return [...starts, ...contains].slice(0, limit)
}

/** Puts a chosen account or emoji in place of the word that asked for it. */
export function completeWord(
    text: string,
    caret: number,
    query: WordQuery,
    chosen: string
): { readonly text: string; readonly caret: number } {
    const insertion = query.kind === 'account' ? formatMentionInsertion(chosen) : `:${chosen}: `
    // A space that already follows is kept as the one after the word.
    const end = text[caret] === ' ' ? caret + 1 : caret
    const { value, caret: next } = replaceMentionRange(text, query.start, end, insertion)
    return { text: value, caret: next }
}

/** Mastodon only draws an emoji that stands apart from the letters around it. */
export function insertEmoji(
    text: string,
    selection: { readonly start: number; readonly end: number },
    shortcode: string
): { readonly text: string; readonly caret: number } {
    const before = text[selection.start - 1]
    const lead = before === undefined || /\s/.test(before) ? '' : ' '
    const { value, caret } = replaceMentionRange(
        text,
        selection.start,
        selection.end,
        `${lead}:${shortcode}: `
    )
    return { text: value, caret }
}

export type EmojiSegment =
    | { readonly kind: 'text'; readonly value: string }
    | { readonly kind: 'emoji'; readonly shortcode: string; readonly imageUrl: string }

/** The text with the shortcodes the server knows set apart. The others stay as written. */
export function emojiSegments(
    text: string,
    images: ReadonlyMap<string, string>
): readonly EmojiSegment[] {
    if (images.size === 0) return [{ kind: 'text', value: text }]
    const segments: EmojiSegment[] = []
    let cursor = 0
    for (const match of text.matchAll(/:([A-Za-z0-9_+-]+):/g)) {
        const imageUrl = images.get(match[1]!)
        if (imageUrl === undefined) continue
        if (match.index > cursor)
            segments.push({ kind: 'text', value: text.slice(cursor, match.index) })
        segments.push({ kind: 'emoji', shortcode: match[1]!, imageUrl })
        cursor = match.index + match[0].length
    }
    if (cursor < text.length) segments.push({ kind: 'text', value: text.slice(cursor) })
    return segments
}
