/**
 * The part of Markdown the assistant writes, read into blocks a phone can show. What is not
 * known stays the text it was.
 */
export type Inline =
    | {
          readonly kind: 'text' | 'strong' | 'emphasis' | 'both' | 'code' | 'underline' | 'spoiler'
          readonly text: string
      }
    | { readonly kind: 'link'; readonly text: string; readonly href: string }

export type MarkdownBlock =
    | { readonly kind: 'paragraph' | 'heading' | 'quote'; readonly content: readonly Inline[] }
    | {
          readonly kind: 'item'
          readonly content: readonly Inline[]
          readonly depth: number
          /** Its number in an ordered list. */
          readonly mark: string | null
      }
    | { readonly kind: 'code'; readonly text: string }
    | { readonly kind: 'table'; readonly rows: readonly (readonly (readonly Inline[])[])[] }
    | { readonly kind: 'rule' }

const INLINE =
    /`([^`\n]+)`|\*\*\*([^*\n]+?)\*\*\*|\*\*([^\n]+?)\*\*|__([^\n]+?)__|\[([^\]\n]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s][^*\n]*?)\*(?!\w)|(?<!\w)_([^_\s][^_\n]*?)_(?!\w)/g

/** Discord underlines what Markdown makes bold, hides a spoiler, and has no named links. */
const DISCORD =
    /`([^`\n]+)`|\*\*\*([^*\n]+?)\*\*\*|\*\*([^\n]+?)\*\*|__([^\n]+?)__|\|\|([^\n]+?)\|\||(?<![\w*])\*([^*\s][^*\n]*?)\*(?!\w)|(?<!\w)_([^_\s][^_\n]*?)_(?!\w)/g

/** A message for Discord: words in the lines they were written in, and nothing else. */
export function readDiscord(text: string): Inline[] {
    const parts: Inline[] = []
    let end = 0
    for (const match of text.matchAll(DISCORD)) {
        if (match.index > end) parts.push({ kind: 'text', text: text.slice(end, match.index) })
        end = match.index + match[0].length
        const kinds = ['code', 'both', 'strong', 'underline', 'spoiler', 'emphasis', 'emphasis']
        const at = match.slice(1).findIndex(found => found !== undefined)
        parts.push({ kind: kinds[at] as 'code', text: match[at + 1]! })
    }
    if (end < text.length) parts.push({ kind: 'text', text: text.slice(end) })
    return parts
}

export function readInline(text: string): Inline[] {
    const parts: Inline[] = []
    let end = 0
    for (const match of text.matchAll(INLINE)) {
        if (match.index > end) parts.push({ kind: 'text', text: text.slice(end, match.index) })
        end = match.index + match[0].length
        const [, code, both, strong, strong2, label, href, soft, soft2] = match
        if (code !== undefined) parts.push({ kind: 'code', text: code })
        else if (both !== undefined) parts.push({ kind: 'both', text: both })
        else if (label !== undefined) parts.push({ kind: 'link', text: label, href: href! })
        else if (strong !== undefined || strong2 !== undefined)
            parts.push({ kind: 'strong', text: (strong ?? strong2)! })
        else parts.push({ kind: 'emphasis', text: (soft ?? soft2)! })
    }
    if (end < text.length) parts.push({ kind: 'text', text: text.slice(end) })
    return parts
}

const cells = (line: string) =>
    line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map(cell => readInline(cell.trim()))

export function readMarkdown(source: string): MarkdownBlock[] {
    const blocks: MarkdownBlock[] = []
    const lines = source.replaceAll('\r\n', '\n').split('\n')
    let words: string[] = []
    const flush = () => {
        const text = words.join('\n').trim()
        words = []
        if (text !== '') blocks.push({ kind: 'paragraph', content: readInline(text) })
    }
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!
        if (/^\s*```/.test(line)) {
            flush()
            const code: string[] = []
            // A block still being written has no end yet.
            while (++index < lines.length && !/^\s*```\s*$/.test(lines[index]!))
                code.push(lines[index]!)
            blocks.push({ kind: 'code', text: code.join('\n') })
            continue
        }
        const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line)
        const item = /^(\s*)(?:[-*+]|(\d{1,3})[.)])\s+(.*)$/.exec(line)
        if (line.trim() === '') flush()
        else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
            flush()
            blocks.push({ kind: 'rule' })
        } else if (heading) {
            flush()
            blocks.push({ kind: 'heading', content: readInline(heading[1]!) })
        } else if (item) {
            flush()
            blocks.push({
                kind: 'item',
                depth: Math.min(3, Math.floor(item[1]!.length / 2)),
                mark: item[2] ?? null,
                content: readInline(item[3]!),
            })
        } else if (/^>\s?/.test(line)) {
            flush()
            blocks.push({ kind: 'quote', content: readInline(line.replace(/^>\s?/, '')) })
        } else if (
            line.includes('|') &&
            /^\s*\|?\s*:?-{2,}[-|:\s]*$/.test(lines[index + 1] ?? '')
        ) {
            flush()
            const rows = [cells(line)]
            index += 1
            while (lines[index + 1]?.includes('|')) rows.push(cells(lines[++index]!))
            blocks.push({ kind: 'table', rows })
        } else words.push(line)
    }
    flush()
    return blocks
}
