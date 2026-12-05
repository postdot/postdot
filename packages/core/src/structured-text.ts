import { MAX_THREAD_MESSAGES } from './thread'

/**
 * Agents sometimes write a thread, its reply and a quote meant for another account as one text
 * with markers such as `[Post 1/3]`, `[Reply]` or `[Quote-tweet from ...]`. Postdot has a field
 * for each of these, so this module finds such markers and proposes the structured form. It is
 * provider-neutral: the caller says whether the channel takes thread messages and first comments.
 */

export interface StructuredTextMessage {
    readonly text: string
    /** What the marker said besides the numbering, such as an attachment instruction. */
    readonly note: string | null
}

export interface StructuredTextQuote {
    /** The marker's own words, such as "Quote-tweet from the founder's account". */
    readonly label: string
    readonly text: string
}

export interface StructuredTextDetection {
    readonly messages: readonly StructuredTextMessage[]
    /** The text under a `[Reply]` or `[First comment]` marker. */
    readonly reply: string | null
    /** Sections meant for another account: each is a separate post on another channel. */
    readonly quotes: readonly StructuredTextQuote[]
}

export interface StructuredTextProposal {
    /** The first entry is the main text; the others are thread messages. */
    readonly messages: readonly StructuredTextMessage[]
    readonly firstComment: string | null
    readonly separatePosts: readonly StructuredTextQuote[]
}

type Line =
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'separator'; readonly text: string }
    | {
          readonly kind: 'numbered'
          readonly text: string
          readonly bracketed: boolean
          readonly index: number
          readonly total: number | null
          readonly note: string | null
          readonly rest: string
      }
    | { readonly kind: 'reply'; readonly text: string; readonly rest: string }
    | {
          readonly kind: 'quote'
          readonly text: string
          readonly label: string
          readonly rest: string
      }

const keyword = '(?:post|tweet|toot|skeet|message|msg|part|thread)'
// `[Post 1/3]`, `[Tweet 2]`, `(1/3)`, `[Post 1/3 - attach cover.png] text`. No two adjacent
// quantifiers may match the same characters: the detector runs on every write, and overlapping
// ones backtrack in cubic time on a long unclosed marker. `](` is a Markdown link, never a marker.
const bracketedNumber = new RegExp(
    `^\\s*[\\[(]\\s*(${keyword}\\s*)?(\\d{1,2})\\s*(?:\\/\\s*(\\d{1,2})\\s*)?(?:[-:,.]([^\\])]*))?[\\])](?!\\()\\s*(.*)$`,
    'i'
)
// `1/3 text`, `1/ text`, `Post 2/3: text`; dates such as 1/3/2026 never match.
const plainNumber = new RegExp(
    `^\\s*(?:${keyword}\\s+)?(\\d{1,2})\\s*\\/\\s*(\\d{1,2})?[:.)]?(?=\\s|$)\\s*(.*)$`,
    'i'
)
const replyMarker = /^\s*\[\s*(?:self[- ]?)?(?:reply|first[- ]comment)\b[^\]]*\](?!\()\s*(.*)$/i
const quoteMarker = /^\s*\[\s*((?:quote|qt)\b[^\]]*)\](?!\()\s*(.*)$/i
const fence = /^\s{0,3}(`{3,}|~{3,})/
const separator = /^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/

function classify(text: string): Line {
    if (separator.test(text)) return { kind: 'separator', text }
    const reply = replyMarker.exec(text)
    if (reply) return { kind: 'reply', text, rest: reply[1] ?? '' }
    const quote = quoteMarker.exec(text)
    if (quote) return { kind: 'quote', text, label: quote[1]!.trim(), rest: quote[2] ?? '' }
    const bracketed = bracketedNumber.exec(text)
    // A bare `[1]` is a footnote: a bracketed number needs a keyword or a total.
    if (bracketed && (bracketed[1] !== undefined || bracketed[3] !== undefined))
        return {
            kind: 'numbered',
            text,
            bracketed: true,
            index: Number(bracketed[2]),
            total: bracketed[3] === undefined ? null : Number(bracketed[3]),
            note: bracketed[4]?.trim() || null,
            rest: bracketed[5] ?? '',
        }
    const plain = plainNumber.exec(text)
    if (plain)
        return {
            kind: 'numbered',
            text,
            bracketed: false,
            index: Number(plain[1]),
            total: plain[2] === undefined ? null : Number(plain[2]),
            note: null,
            rest: plain[3] ?? '',
        }
    return { kind: 'text', text }
}

/** Numbering counts only as 1, 2, 3... with one shared total that covers every part. */
function validNumbering(lines: readonly Line[]): boolean {
    const numbered = lines.filter(line => line.kind === 'numbered')
    if (numbered.length < 2 || numbered.length > MAX_THREAD_MESSAGES) return false
    const totals = new Set(numbered.flatMap(line => (line.total === null ? [] : [line.total])))
    if (totals.size > 1) return false
    const total = [...totals][0]
    if (total !== undefined && total < numbered.length) return false
    return numbered.every((line, position) => line.index === position + 1)
}

function demote(line: Line): Line {
    return line.kind === 'numbered' ? { kind: 'text', text: line.text } : line
}

function tidy(lines: readonly string[]): string {
    const kept = [...lines]
    // Separators and blank lines at a section's edges divide sections; inside, they are copy.
    while (kept.length && (!kept[0]!.trim() || separator.test(kept[0]!))) kept.shift()
    while (kept.length && (!kept.at(-1)!.trim() || separator.test(kept.at(-1)!))) kept.pop()
    return kept.join('\n')
}

/** Finds structure written as text markers. Returns null for ordinary text. */
export function detectStructuredText(text: string): StructuredTextDetection | null {
    const raw = text.replace(/\r\n?/g, '\n').split('\n')
    // Markers inside a fenced code block are an example, not structure.
    let open: string | null = null
    let lines = raw.map((line): Line => {
        const marker = fence.exec(line)?.[1]
        if (open !== null) {
            if (marker && marker[0] === open[0] && marker.length >= open.length) open = null
            return { kind: 'text', text: line }
        }
        if (marker) {
            open = marker
            return { kind: 'text', text: line }
        }
        return classify(line)
    })
    // An unbracketed `1/2` starts a part only after a blank line or a separator.
    lines = lines.map((line, position) => {
        if (line.kind !== 'numbered' || line.bracketed || position === 0) return line
        const previous = lines[position - 1]!
        return previous.kind === 'separator' || !previous.text.trim() ? line : demote(line)
    })
    if (!validNumbering(lines)) lines = lines.map(demote)
    if (!lines.some(line => line.kind !== 'text' && line.kind !== 'separator')) return null

    type Section = {
        kind: 'lead' | 'numbered' | 'reply' | 'quote'
        note: string | null
        label: string
        lines: string[]
    }
    const sections: Section[] = [{ kind: 'lead', note: null, label: '', lines: [] }]
    for (const line of lines) {
        if (line.kind === 'text' || line.kind === 'separator') {
            sections.at(-1)!.lines.push(line.text)
            continue
        }
        sections.push({
            kind: line.kind,
            note: line.kind === 'numbered' ? line.note : null,
            label: line.kind === 'quote' ? line.label : '',
            lines: line.rest.trim() ? [line.rest] : [],
        })
    }

    const lead = tidy(sections[0]!.lines)
    const messages: StructuredTextMessage[] = []
    const replies: string[] = []
    const quotes: StructuredTextQuote[] = []
    for (const section of sections.slice(1)) {
        const body = tidy(section.lines)
        if (section.kind === 'numbered') messages.push({ text: body, note: section.note })
        else if (section.kind === 'reply') {
            if (body) replies.push(body)
        } else if (section.kind === 'quote') {
            if (body) quotes.push({ label: section.label, text: body })
        }
    }
    // Text before the first numbered part opens the first message.
    if (lead) {
        if (messages.length > 0)
            messages[0] = {
                ...messages[0]!,
                text: messages[0]!.text ? `${lead}\n\n${messages[0]!.text}` : lead,
            }
        else messages.push({ text: lead, note: null })
    }
    const kept = messages.filter(message => message.text)
    if (kept.length === 0) return null
    return { messages: kept, reply: replies.length ? replies.join('\n\n') : null, quotes }
}

/**
 * Where each part goes on one channel. Without a first comment, the reply becomes the last thread
 * message, which is how a reply under one's own thread reads on the platform.
 */
export function proposeStructuredSplit(
    detection: StructuredTextDetection,
    channel: { readonly thread: boolean; readonly firstComment: boolean }
): StructuredTextProposal | null {
    if (!channel.thread) return null
    const messages = [...detection.messages]
    let firstComment: string | null = null
    if (detection.reply !== null) {
        if (channel.firstComment) firstComment = detection.reply
        else messages.push({ text: detection.reply, note: null })
    }
    return {
        messages: messages.slice(0, MAX_THREAD_MESSAGES),
        firstComment,
        separatePosts: detection.quotes,
    }
}

/**
 * The same text with its structure markers removed, for a channel that publishes one message:
 * the parts follow each other as paragraphs and the reply closes the text. Quotes are left out,
 * since they belong to another account.
 */
export function plainStructuredText(detection: StructuredTextDetection): string {
    const parts = detection.messages.map(message => message.text)
    if (detection.reply !== null) parts.push(detection.reply)
    return parts.join('\n\n')
}

/** Whether a channel profile's content takes thread messages. */
export function profileSupportsThread(profile: { readonly contentSchema: unknown }): boolean {
    const schema = profile.contentSchema
    if (!schema || typeof schema !== 'object') return false
    const properties = (schema as { properties?: unknown }).properties
    return (
        !!properties &&
        typeof properties === 'object' &&
        'thread' in properties &&
        !!(properties as Record<string, unknown>).thread
    )
}
