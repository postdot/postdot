import { parseDocument } from 'htmlparser2'

/**
 * Reads an RSS 2.0 or Atom document into items a feed can turn into drafts.
 *
 * The parser is deliberately small: it walks the tree htmlparser2 built, keeps
 * text and drops markup, and refuses anything that is not one of the two shapes
 * it names. Every bound here exists because the document comes from the open
 * internet: an item count, a title and summary length, and a whole-document byte
 * cap enforced by the caller.
 *
 * Nothing from the document is interpreted as HTML or as a URL to fetch. A
 * summary becomes plain text, so a feed cannot inject markup into the composer.
 */

export const feedParseLimits = {
    maxItems: 200,
    maxTitleLength: 1_000,
    maxSummaryLength: 20_000,
} as const

export interface ParsedFeedItem {
    readonly guid: string
    readonly link: string
    readonly title: string
    readonly summary: string | null
    readonly publishedAt: number | null
}

export interface ParsedFeed {
    readonly title: string | null
    readonly items: readonly ParsedFeedItem[]
}

export type FeedParseErrorCode = 'malformed' | 'not_a_feed'

export class FeedParseError extends Error {
    constructor(
        readonly code: FeedParseErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'FeedParseError'
    }
}

interface Node {
    readonly type: string
    readonly name?: string
    readonly data?: string
    readonly children?: readonly Node[]
}

function tagOf(node: Node): string {
    return node.type === 'tag' || node.type === 'script' || node.type === 'style'
        ? (node.name ?? '').toLowerCase()
        : ''
}

function childrenNamed(node: Node, name: string): Node[] {
    const wanted = name.toLowerCase()
    return (node.children ?? []).filter(child => tagOf(child) === wanted)
}

function childNamed(node: Node, name: string): Node | null {
    const wanted = name.toLowerCase()
    return (node.children ?? []).find(child => tagOf(child) === wanted) ?? null
}

/** Text content, with markup dropped and whitespace collapsed. */
function textOf(node: Node | null): string {
    if (node === null) return ''
    if (node.type === 'text') return node.data ?? ''
    if (node.type === 'tag' || node.type === 'root' || node.type === 'cdata') {
        const inner = (node.children ?? []).map(child => textOf(child)).join('')
        return inner === '' ? (node.data ?? '') : inner
    }
    return ''
}

function normalize(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

/**
 * A feed carries HTML inside its text fields, and an escaped field decodes to
 * markup after XML parsing. Script and style bodies go first, then the tags, so
 * what the composer stores is the sentence a person wrote.
 */
function plainText(value: string): string {
    return normalize(
        value
            .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
            .replace(/<[^>]*>/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
    )
}

function clip(value: string, limit: number): string {
    return value.length <= limit ? value : value.slice(0, limit)
}

function timestampOf(value: string): number | null {
    const text = value.trim()
    if (text === '') return null
    const parsed = Date.parse(text)
    return Number.isFinite(parsed) ? parsed : null
}

/** The first `href` of an Atom link, preferring `rel="alternate"`. */
function atomLink(entry: Node): string {
    const links = childrenNamed(entry, 'link')
    const href = (node: Node) => {
        const attribute = (node as unknown as { attribs?: Record<string, string> }).attribs
        return attribute?.href?.trim() ?? ''
    }
    const alternate = links.find(node => {
        const attributes = (node as unknown as { attribs?: Record<string, string> }).attribs
        const rel = attributes?.rel?.trim()
        return rel === undefined || rel === '' || rel === 'alternate'
    })
    const chosen = alternate ?? links[0]
    return chosen === undefined ? '' : href(chosen)
}

function rssItem(item: Node): ParsedFeedItem | null {
    const title = clip(plainText(textOf(childNamed(item, 'title'))), feedParseLimits.maxTitleLength)
    const link = normalize(textOf(childNamed(item, 'link')))
    const guid = normalize(textOf(childNamed(item, 'guid')))
    const summary = plainText(
        textOf(childNamed(item, 'description')) || textOf(childNamed(item, 'summary'))
    )
    if (title === '' && link === '') return null
    return {
        guid: guid === '' ? link : guid,
        link,
        title: title === '' ? clip(link, feedParseLimits.maxTitleLength) : title,
        summary: summary === '' ? null : clip(summary, feedParseLimits.maxSummaryLength) || null,
        publishedAt: timestampOf(
            textOf(childNamed(item, 'pubDate')) || textOf(childNamed(item, 'date'))
        ),
    }
}

function atomEntry(entry: Node): ParsedFeedItem | null {
    const title = clip(
        plainText(textOf(childNamed(entry, 'title'))),
        feedParseLimits.maxTitleLength
    )
    const link = atomLink(entry)
    const guid = normalize(textOf(childNamed(entry, 'id')))
    const summary = plainText(
        textOf(childNamed(entry, 'summary')) || textOf(childNamed(entry, 'content'))
    )
    if (title === '' && link === '') return null
    return {
        guid: guid === '' ? link : guid,
        link,
        title: title === '' ? clip(link, feedParseLimits.maxTitleLength) : title,
        summary: summary === '' ? null : clip(summary, feedParseLimits.maxSummaryLength) || null,
        publishedAt:
            timestampOf(textOf(childNamed(entry, 'published'))) ??
            timestampOf(textOf(childNamed(entry, 'updated'))),
    }
}

/** Parses one document, or explains why it is not a feed this runtime reads. */
export function parseFeed(document: string): ParsedFeed {
    // htmlparser2 reads anything, so an obvious non-document is refused here
    // instead of being reported as a feed of the wrong shape.
    if (!document.trimStart().startsWith('<'))
        throw new FeedParseError('malformed', 'The feed document is not XML')
    let root: Node
    try {
        root = parseDocument(document, { xmlMode: true }) as unknown as Node
    } catch {
        throw new FeedParseError('malformed', 'The feed document is not readable XML')
    }
    const elements = (root.children ?? []).filter(child => tagOf(child) !== '')
    const top = elements[0]
    if (top === undefined)
        throw new FeedParseError('not_a_feed', 'The document has no root element')

    const name = tagOf(top)
    if (name === 'rss') {
        const channel = childNamed(top, 'channel')
        if (channel === null)
            throw new FeedParseError('not_a_feed', 'The RSS document has no channel')
        const items = childrenNamed(channel, 'item')
            .map(rssItem)
            .filter((item): item is ParsedFeedItem => item !== null)
            .slice(0, feedParseLimits.maxItems)
        return {
            title: plainText(textOf(childNamed(channel, 'title'))) || null,
            items,
        }
    }
    if (name === 'feed') {
        const entries = childrenNamed(top, 'entry')
            .map(atomEntry)
            .filter((item): item is ParsedFeedItem => item !== null)
            .slice(0, feedParseLimits.maxItems)
        return {
            title: plainText(textOf(childNamed(top, 'title'))) || null,
            items: entries,
        }
    }
    throw new FeedParseError(
        'not_a_feed',
        'The document is neither an RSS channel nor an Atom feed'
    )
}

/** The content type a feed server should have sent, kept for diagnostics only. */
export function looksLikeFeed(contentType: string, body: string): boolean {
    if (/application\/(rss|atom)\+xml|application\/xml|text\/xml/i.test(contentType)) return true
    const head = body.slice(0, 512).toLowerCase()
    return head.includes('<rss') || head.includes('<feed')
}
