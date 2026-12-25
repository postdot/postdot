import type { ChannelProfileDefinition } from './channel-profile'
import type { SourceContent } from './source-content'
import { adaptSourceContentToProfile, type TargetContent } from './target-content'
import { MAX_THREAD_MESSAGES } from './thread'

/**
 * Bringing past posts (SPEC-030): what an account already published, read once from the network
 * and kept as posts of the project. These rules decide what comes, what stays out, and which
 * messages are one post. They know no network by name.
 */

const dayMs = 24 * 60 * 60 * 1_000

export const pastPostsLimits = {
    /** Posts brought by one run, whatever the range. */
    posts: 1_000,
    /** Messages read by one run, so that an account of reposts cannot keep it busy for days. */
    reads: 10_000,
    /** Pictures copied for one message. */
    pictures: 4,
    /** The longest side of a copied picture, in pixels. */
    pictureEdge: 2_048,
    /** Replies held until the message they follow is read. */
    waiting: 500,
} as const

/** What a copied picture weighs, on the high side: the room announced before an import starts. */
export const pastPostsPictureBytes = 600_000

export const pastPostsRanges = ['3_months', '1_year', 'all'] as const
export type PastPostsRange = (typeof pastPostsRanges)[number]

/** The oldest moment a range reaches, or null when it has no beginning. */
export function pastPostsSince(range: PastPostsRange, now: number): number | null {
    if (range === 'all') return null
    return Math.max(0, now - (range === '3_months' ? 91 : 366) * dayMs)
}

export type PastPostsState = 'queued' | 'running' | 'stopped' | 'completed' | 'failed'

/** Why an import could not go on. Every one of them leaves a state that the next run finishes. */
export type PastPostsProblem =
    | 'reconnect'
    | 'forbidden'
    | 'missing_permission'
    | 'unavailable'
    | 'invalid_response'
    | 'channel_changed'

/** Why a network has no button. */
export type PastPostsUnsupported =
    | 'no_reliable_history'
    | 'wider_authorization'
    | 'billed_reads_off'
    | 'manual_channel'
    | 'not_connected'

export interface PastPicture {
    readonly url: string
    readonly description: string | null
}

/** One message as its network returned it, in the words of these rules. */
export interface PastMessage {
    readonly externalId: string
    readonly externalUrl: string | null
    readonly title: string | null
    readonly text: string
    /** The same words without markup, when the channel holds markup such as HTML. */
    readonly plain?: string
    readonly publishedAt: number
    /** `restricted` is read by some; `direct` is a private message and never kept. */
    readonly visibility: 'public' | 'restricted' | 'direct'
    readonly repost: boolean
    readonly quote: boolean
    readonly replyTo: { readonly externalId: string; readonly own: boolean } | null
    /** Pictures, and the covers of videos: a video itself stays on the network. */
    readonly pictures: readonly PastPicture[]
    readonly video: boolean
    /** The channel's own fields, such as who may read it or its content warning. */
    readonly options: Readonly<Record<string, unknown>>
    /** The counts that came with it, under the names the usual collection gives them. */
    readonly metrics: Readonly<Record<string, number>>
    /** What the usual collection calls this message, when that is not its identifier. */
    readonly metricsSubject?: string
}

export const pastLeftOutReasons = ['direct', 'repost', 'reply', 'empty'] as const
export type PastLeftOutReason = (typeof pastLeftOutReasons)[number]

/** Why a message by itself does not become a post, or null when it does. */
export function pastMessageLeftOut(message: PastMessage): PastLeftOutReason | null {
    if (message.visibility === 'direct') return 'direct'
    if (message.repost) return 'repost'
    if (message.replyTo !== null && !message.replyTo.own) return 'reply'
    const said = message.text.trim() !== '' || (message.title?.trim() ?? '') !== ''
    if (said || (!message.quote && (message.pictures.length > 0 || message.video))) return null
    return 'empty'
}

/** One post: a first message and what its author added under it, oldest first. */
export interface PastPost {
    readonly first: PastMessage
    readonly replies: readonly PastMessage[]
}

/**
 * Makes posts from a page read from newest to oldest. A reply arrives before the message it
 * follows, often on another page: it waits, and `waiting` goes into the next call. What still
 * waits when nothing is left to read followed something out of reach, and is let go.
 */
export function foldPastPage(
    page: readonly PastMessage[],
    waiting: readonly PastMessage[]
): {
    readonly posts: readonly PastPost[]
    readonly waiting: readonly PastMessage[]
    readonly leftOut: number
} {
    const held = new Map(waiting.map(message => [message.externalId, message]))
    const roots: PastMessage[] = []
    const refused = new Set<string>()
    for (const message of page) {
        if (pastMessageLeftOut(message) !== null) refused.add(message.externalId)
        else if (message.replyTo === null) roots.push(message)
        else held.set(message.externalId, message)
    }
    const children = new Map<string, PastMessage[]>()
    for (const message of held.values()) {
        const parent = message.replyTo!.externalId
        children.set(parent, [...(children.get(parent) ?? []), message])
    }
    const take = (id: string): PastMessage[] => {
        const found: PastMessage[] = []
        const from = [id]
        while (from.length > 0) {
            for (const child of children.get(from.pop()!) ?? []) {
                if (!held.delete(child.externalId)) continue
                found.push(child)
                from.push(child.externalId)
            }
        }
        return found
    }
    // What follows an answer to somebody else belongs to that conversation.
    let leftOut = refused.size
    for (const id of refused) leftOut += take(id).length
    const posts = roots.map(first => ({
        first,
        replies: take(first.externalId).sort(
            (one, other) =>
                one.publishedAt - other.publishedAt ||
                one.externalId.localeCompare(other.externalId, 'en', { numeric: true })
        ),
    }))
    const rest = [...held.values()]
    const kept = rest.slice(-pastPostsLimits.waiting)
    return { posts, waiting: kept, leftOut: leftOut + rest.length - kept.length }
}

/** Whether everything on a page, and so everything after it, is older than the range. */
export function pastPageIsBefore(page: readonly PastMessage[], since: number | null): boolean {
    return since !== null && page.length > 0 && page.every(message => message.publishedAt < since)
}

/** Everybody can read a post when everybody can read its first message. */
export function pastPostVisibility(post: PastPost): 'public' | 'restricted' {
    return post.first.visibility === 'public' ? 'public' : 'restricted'
}

/** How far apart the same post may be on two networks. */
export const samePastPostWithinMs = 2 * dayMs

/**
 * A text without what differs from one network to another for the same post: addresses, the tags
 * at its end, spaces and case. Empty when nothing else was said, and then it matches nothing.
 */
export function comparablePastText(...parts: readonly (string | null | undefined)[]): string {
    return parts
        .filter(part => part !== null && part !== undefined)
        .join(' ')
        .normalize('NFKC')
        .replace(/https?:\/\/[^\s<>"'“”«»]+/giu, ' ')
        .replace(/(?:\s*[#＃][\p{L}\p{M}\p{N}_-]+)+\s*$/u, '')
        .toLowerCase()
        .replace(/[\s\p{Cf}]+/gu, '')
}

export function samePastPost(
    one: { readonly comparable: string; readonly publishedAt: number },
    other: { readonly comparable: string; readonly publishedAt: number }
): boolean {
    return (
        one.comparable !== '' &&
        one.comparable === other.comparable &&
        Math.abs(one.publishedAt - other.publishedAt) <= samePastPostWithinMs
    )
}

export interface PastPostMedia {
    readonly assetId: string
    readonly description: string | null
}

/** A message as it is kept, with the pictures copied for it. */
export interface KeptMessage {
    readonly text: string
    readonly media: readonly PastPostMedia[]
}

const attachments = (media: readonly PastPostMedia[]) =>
    media.map(item => {
        const accessibilityText = item.description?.trim() ?? ''
        return accessibilityText === ''
            ? { assetId: item.assetId }
            : { assetId: item.assetId, accessibilityText }
    })

/**
 * The content of an imported post: what the project shares between channels, and this channel's
 * version of it. Nothing is checked against the limits of today: the network already took it.
 */
export function pastPostContent(input: {
    readonly profile: ChannelProfileDefinition
    readonly title: string | null
    /** What the first message says without its markup, when it has some. */
    readonly plain?: string | undefined
    readonly first: KeptMessage
    readonly replies: readonly KeptMessage[]
    readonly options: Readonly<Record<string, unknown>>
}): { readonly source: SourceContent; readonly target: TargetContent } {
    const { first, options, profile } = input
    // A reply always has words in a thread: the pictures of a silent one join what came before.
    const messages = [{ text: first.text, media: [...first.media] }]
    for (const reply of input.replies) {
        const last = messages.at(-1)!
        if (reply.text.trim() === '') last.media.push(...reply.media)
        else if (messages.length === MAX_THREAD_MESSAGES) {
            last.text = `${last.text}\n\n${reply.text}`
            last.media.push(...reply.media)
        } else messages.push({ text: reply.text, media: [...reply.media] })
    }
    const [opening, ...rest] = messages as [(typeof messages)[0], ...typeof messages]
    const title = input.title?.trim() ?? ''
    const body = (text: string) =>
        text.trim() === '' ? {} : { body: { text, format: 'plain_text' as const } }
    const headline = title === '' ? {} : { headline: title }
    const target = {
        ...options,
        ...adaptSourceContentToProfile(
            { ...body(opening.text), ...headline, media: attachments(opening.media) },
            profile
        ),
        ...(rest.length === 0
            ? {}
            : {
                  thread: rest.map(message => ({
                      text: message.text,
                      ...(message.media.length === 0 ? {} : { media: attachments(message.media) }),
                  })),
              }),
    }
    const words = messages
        .map((message, at) => (at === 0 ? (input.plain ?? message.text) : message.text))
        .filter(text => text.trim() !== '')
    return {
        source: {
            ...body(words.join('\n\n')),
            ...headline,
            media: attachments(messages.flatMap(message => message.media)),
        },
        target,
    }
}
