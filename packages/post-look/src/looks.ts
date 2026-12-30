import { countBlueskyGraphemes } from '@postdot/bluesky/text'
import type { TextCountUnit } from '@postdot/core'
import { countInstagramCaption, INSTAGRAM_CAPTION_FOLD_GRAPHEMES } from '@postdot/instagram/text'
import { countLinkedInText, LINKEDIN_FEED_FOLD_GRAPHEMES } from '@postdot/linkedin/text'
import { countMastodonCharacters } from '@postdot/mastodon/text'
import { countThreadsText } from '@postdot/threads/text'
import { measureXPostText } from '@postdot/x/text'

/** The destination's own counting and the point where its feed hides the rest. */
export interface PostTextRule {
    readonly count: (text: string) => number | null
    readonly unit: Extract<TextCountUnit, 'graphemes' | 'weighted'>
    /** Where the feed stops showing text, in `count`'s unit; absent folds on the limit. */
    readonly foldAt?: number
}

/** How a network draws a post, as plain facts a surface draws with its own means. */
export interface PostLook {
    readonly layout: 'professional' | 'article' | 'message' | 'social'
    /** The network's page belongs to the account, so media keeps its full size. */
    readonly accountDriven: boolean
    readonly mosaic?: 'tight' | 'spaced'
    /**
     * How the platform draws its post menu: a horizontal "…" (the default), a vertical ⋮,
     * or none in the header (Mastodon keeps it in the action row, Telegram has none).
     */
    readonly menu?: 'horizontal' | 'vertical' | 'none'
    /**
     * The platform draws the post as a card: text across the full width under the header
     * and media edge to edge (Facebook, Instagram, Telegram), not in an avatar column.
     */
    readonly card?: boolean
    /** The media comes before the text, which reads as its caption (Instagram, Telegram). */
    readonly mediaFirst?: boolean
    /** The caption starts with the account name in bold (Instagram). */
    readonly captionAuthor?: boolean
    /** false: the platform shows no reply, repost or like row under the post (Telegram). */
    readonly actions?: boolean
    /** How the platform counts the text and where its feed stops showing it. */
    readonly text?: PostTextRule
    /**
     * How the feed lays out several images: how many it shows at once, whether the rest
     * become a count on the last tile, and whether it swipes through them instead.
     */
    readonly gallery?: {
        readonly maxVisible: number
        readonly countOverlay?: boolean
        readonly carousel?: boolean
        /**
         * From this many pictures, the feed draws a row that swipes sideways instead of tiles:
         * every picture at the same height and in its own shape, between these ratios.
         */
        readonly strip?: {
            readonly from: number
            readonly minRatio: number
            readonly maxRatio: number
        }
    }
    /**
     * Where the feed draws the card it makes from the first link in the text. A platform
     * that shows no card keeps the link as plain text.
     */
    readonly linkCard?: 'card' | 'none'
}

/**
 * Attachments that fit this version of the channel, before the feed groups them. Without a
 * gallery of its own, such as an article with one cover, the extra ones stay in sight: the
 * author has to choose which to remove.
 */
export function previewPictures<T>(
    look: Pick<PostLook, 'gallery'> | null | undefined,
    attached: readonly T[],
    limit: number | null
): readonly T[] {
    return look?.gallery === undefined || limit === null ? attached : attached.slice(0, limit)
}

/**
 * The row a feed draws for this many pictures, or null when it draws them as tiles. What the
 * channel's own rules leave out is never drawn, so an earlier limit of four stays four tiles.
 */
export function pictureStrip(
    look: Pick<PostLook, 'gallery'> | null | undefined,
    count: number,
    limit: number | null
) {
    const strip = look?.gallery?.strip
    const shown = Math.min(count, limit ?? count)
    return strip !== undefined && shown >= strip.from ? { ...strip, shown } : null
}

/** A picture's shape in that row; one whose size is unknown reads as a square. */
export function stripRatio(
    strip: { readonly minRatio: number; readonly maxRatio: number },
    width: number | null | undefined,
    height: number | null | undefined
): number {
    const own = width && height ? width / height : 1
    return Math.min(strip.maxRatio, Math.max(strip.minRatio, own))
}

const article = { layout: 'article', accountDriven: true, mediaFirst: true } as const

/** Every built-in network that has a look of its own, by provider id. */
export const postLooks = {
    bluesky: {
        layout: 'social',
        accountDriven: true,
        text: { count: countBlueskyGraphemes, unit: 'graphemes' },
        mosaic: 'spaced',
        // The shapes its own app keeps in a gallery (`components/images/Gallery/const.ts`).
        gallery: { maxVisible: 4, strip: { from: 5, minRatio: 2 / 3, maxRatio: 3 / 2 } },
        linkCard: 'card',
    },
    dailydev: article,
    devto: article,
    discord: { layout: 'message', accountDriven: true },
    discourse: article,
    facebook: { layout: 'social', accountDriven: true, card: true },
    ghost: article,
    hashnode: article,
    instagram: {
        layout: 'social',
        accountDriven: false,
        card: true,
        mediaFirst: true,
        captionAuthor: true,
        text: {
            count: countInstagramCaption,
            unit: 'graphemes',
            foldAt: INSTAGRAM_CAPTION_FOLD_GRAPHEMES,
        },
        gallery: { maxVisible: 20, carousel: true },
        linkCard: 'none',
    },
    lemmy: article,
    linkedin: {
        layout: 'professional',
        accountDriven: true,
        text: {
            count: countLinkedInText,
            unit: 'graphemes',
            foldAt: LINKEDIN_FEED_FOLD_GRAPHEMES,
        },
        gallery: { maxVisible: 4, countOverlay: true },
        linkCard: 'card',
    },
    mastodon: {
        layout: 'social',
        accountDriven: true,
        mosaic: 'tight',
        text: { count: countMastodonCharacters, unit: 'graphemes' },
        menu: 'none',
        gallery: { maxVisible: 4 },
        linkCard: 'card',
    },
    matrix: { layout: 'message', accountDriven: true },
    medium: article,
    micropub: article,
    misskey: { layout: 'social', accountDriven: true, mosaic: 'tight' },
    nostr: { layout: 'social', accountDriven: true, mosaic: 'tight' },
    pinterest: article,
    pixelfed: { layout: 'social', accountDriven: true, mosaic: 'tight' },
    reddit: article,
    slack: { layout: 'message', accountDriven: true },
    telegram: {
        layout: 'social',
        accountDriven: false,
        menu: 'none',
        card: true,
        mediaFirst: true,
        actions: false,
    },
    threads: {
        layout: 'social',
        accountDriven: true,
        text: { count: countThreadsText, unit: 'graphemes' },
        gallery: { maxVisible: 4 },
        linkCard: 'card',
    },
    tiktok: { layout: 'social', accountDriven: false, menu: 'vertical' },
    wordpress: article,
    x: {
        layout: 'social',
        accountDriven: true,
        text: { count: measureXPostText, unit: 'weighted' },
        // Seen in the app, which documents neither the row nor its shapes.
        gallery: { maxVisible: 4, strip: { from: 5, minRatio: 3 / 4, maxRatio: 2 } },
        linkCard: 'card',
    },
    youtube: { layout: 'social', accountDriven: false, menu: 'vertical' },
} as const satisfies Readonly<Record<string, PostLook>>

export type PostLookId = keyof typeof postLooks

/** The look of a channel, or null for one the operator describes by hand. */
export function postLookFor(
    execution: { readonly kind?: string; readonly contractId?: string } | null | undefined
): PostLook | null {
    const id = execution?.kind === 'built_in' ? execution.contractId : undefined
    return id !== undefined && Object.hasOwn(postLooks, id) ? postLooks[id as PostLookId] : null
}
