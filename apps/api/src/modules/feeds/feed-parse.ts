import { parseDocument } from 'htmlparser2'

/**
 * Reads an RSS 2.0 or Atom document into items a feed can turn into drafts.
 *
 * The parser is deliberately small: it walks the tree htmlparser2 built, keeps
 * text and drops markup, and refuses anything that is not one of the two shapes
 * it names. Every bound here exists because the document comes from the open
 * internet: an item count, field lengths, a whole-document size cap, and a
 * node-and-depth cap checked before any recursive walk, so a hostile shape
 * costs one refused poll instead of the process stack.
 *
 * Nothing from the document is interpreted as HTML or as a URL to fetch. A
 * summary becomes plain text, so a feed cannot inject markup into the composer.
 */

export const feedParseLimits = {
    maxItems: 200,
    maxTitleLength: 1_000,
    maxSummaryLength: 20_000,
    maxLinkLength: 2_000,
    maxGuidLength: 2_000,
    /** The caller caps the response at about one megabyte; the parser refuses more itself. */
    maxDocumentLength: 1_048_576,
    /** Markup inside a field can nest far past anything a real feed writes. */
    maxDepth: 64,
    maxNodes: 100_000,
    /** Text handed to the tag stripping below, before it shrinks to a field limit. */
    maxFieldLength: 100_000,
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

export type FeedParseErrorCode = 'malformed' | 'not_a_feed' | 'too_large' | 'too_deep'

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
            .slice(0, feedParseLimits.maxFieldLength)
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

/**
 * Walks the parsed tree once, iteratively, so a document nested a hundred
 * thousand tags deep is refused instead of overflowing the recursive text
 * walk below. The byte cap at the fetch bounds the input; this bounds the
 * shape the caller's stack and item work have to survive.
 */
function checkDocumentBounds(root: Node): void {
    let nodes = 0
    const stack: { readonly node: Node; readonly depth: number }[] = [{ node: root, depth: 0 }]
    while (stack.length > 0) {
        const { node, depth } = stack.pop()!
        nodes += 1
        if (nodes > feedParseLimits.maxNodes)
            throw new FeedParseError('too_large', 'The feed document has too many elements')
        if (depth > feedParseLimits.maxDepth)
            throw new FeedParseError('too_deep', 'The feed document is nested too deeply')
        for (const child of node.children ?? []) stack.push({ node: child, depth: depth + 1 })
    }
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
    const link = clip(normalize(textOf(childNamed(item, 'link'))), feedParseLimits.maxLinkLength)
    const guid = clip(normalize(textOf(childNamed(item, 'guid'))), feedParseLimits.maxGuidLength)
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
    const link = clip(atomLink(entry), feedParseLimits.maxLinkLength)
    const guid = clip(normalize(textOf(childNamed(entry, 'id'))), feedParseLimits.maxGuidLength)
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
    if (document.length > feedParseLimits.maxDocumentLength)
        throw new FeedParseError('too_large', 'The feed document is too large')
    let root: Node
    try {
        root = parseDocument(document, { xmlMode: true }) as unknown as Node
    } catch {
        throw new FeedParseError('malformed', 'The feed document is not readable XML')
    }
    checkDocumentBounds(root)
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
            .slice(0, feedParseLimits.maxItems)
            .map(rssItem)
            .filter((item): item is ParsedFeedItem => item !== null)
        return {
            title: plainText(textOf(childNamed(channel, 'title'))) || null,
            items,
        }
    }
    if (name === 'feed') {
        const entries = childrenNamed(top, 'entry')
            .slice(0, feedParseLimits.maxItems)
            .map(atomEntry)
            .filter((item): item is ParsedFeedItem => item !== null)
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
