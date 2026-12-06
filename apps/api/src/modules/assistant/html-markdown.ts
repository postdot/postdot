import { parseDocument } from 'htmlparser2'

/**
 * Turns a fetched HTML page into short, readable Markdown for the Assistant (SPEC-019). It keeps
 * the main text, headings, lists, links, quotes, code and simple tables, and drops scripts,
 * styles, navigation, forms and media. It renders nothing and runs no page code.
 */

/** The parts of htmlparser2's DOM this converter reads. */
interface Node {
    readonly type: string
    readonly data?: string
    readonly name?: string
    readonly attribs?: Record<string, string>
    readonly children?: readonly Node[]
}
interface Element extends Node {
    readonly name: string
    readonly attribs: Record<string, string>
    readonly children: readonly Node[]
}

const dropped = new Set([
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'canvas',
    'iframe',
    'object',
    'embed',
    'video',
    'audio',
    'picture',
    'img',
    'form',
    'button',
    'input',
    'select',
    'textarea',
    'nav',
    'header',
    'footer',
    'aside',
    'dialog',
    'menu',
    'head',
])
const blocks = new Set([
    'p',
    'div',
    'section',
    'article',
    'main',
    'figure',
    'figcaption',
    'details',
    'summary',
    'address',
    'dl',
    'dt',
    'dd',
    'body',
    'html',
])
const noiseRoles = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search'])
const noiseClass =
    /(^|[\s_-])(cookie|consent|newsletter|subscribe|share|social|related|sidebar|breadcrumb|advert|promo|popup|modal)([\s_-]|$)/i

function isElement(node: Node): node is Element {
    return node.type === 'tag' || node.type === 'script' || node.type === 'style'
}

function isNoise(element: Element): boolean {
    if (dropped.has(element.name)) return true
    const attribs = element.attribs
    if (attribs.hidden !== undefined || attribs['aria-hidden'] === 'true') return true
    if (noiseRoles.has(attribs.role ?? '')) return true
    return noiseClass.test(`${attribs.class ?? ''} ${attribs.id ?? ''}`)
}

function find(nodes: readonly Node[], test: (element: Element) => boolean): Element | undefined {
    for (const node of nodes) {
        if (!isElement(node)) continue
        if (test(node)) return node
        const inner = find(node.children, test)
        if (inner !== undefined) return inner
    }
    return undefined
}

function plain(nodes: readonly Node[]): string {
    let out = ''
    for (const node of nodes) {
        if (node.type === 'text') out += node.data ?? ''
        else if (isElement(node) && !dropped.has(node.name)) out += plain(node.children)
    }
    return out.replace(/\s+/g, ' ').trim()
}

function safeHref(href: string | undefined, base: URL): string | null {
    if (href === undefined) return null
    try {
        const url = new URL(href, base)
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
    } catch {
        return null
    }
}

/** Markdown control characters in page text would change the structure; escape the risky ones. */
function escapeInline(value: string): string {
    return value.replace(/([\\`*_[\]])/g, '\\$1')
}

class Writer {
    private readonly parts: string[] = []
    private length = 0
    constructor(private readonly limit: number) {}

    get full() {
        return this.length >= this.limit
    }
    push(value: string) {
        if (this.full) return
        this.parts.push(value)
        this.length += value.length
    }
    toString() {
        return this.parts.join('')
    }
}

function inline(nodes: readonly Node[], base: URL): string {
    let out = ''
    for (const node of nodes) {
        if (node.type === 'text') {
            out += escapeInline((node.data ?? '').replace(/\s+/g, ' '))
            continue
        }
        if (!isElement(node) || isNoise(node)) continue
        const inner = () => inline(node.children, base)
        switch (node.name) {
            case 'br':
                out += '\n'
                break
            case 'a': {
                const label = inner().trim()
                const href = safeHref(node.attribs.href, base)
                out += href === null || label === '' ? label : `[${label}](${href})`
                break
            }
            case 'strong':
            case 'b': {
                const value = inner().trim()
                out += value === '' ? '' : ` **${value}** `
                break
            }
            case 'em':
            case 'i': {
                const value = inner().trim()
                out += value === '' ? '' : ` _${value}_ `
                break
            }
            case 'code':
                out += `\`${plain(node.children).replace(/`/g, "'")}\``
                break
            default:
                out += inner()
        }
    }
    return out
}

function cleanLine(value: string): string {
    return value
        .replace(/[ \t]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .trim()
}

function block(nodes: readonly Node[], base: URL, writer: Writer, depth: number): void {
    let buffer: Node[] = []
    const flush = () => {
        const text = cleanLine(inline(buffer, base))
        if (text !== '') writer.push(`${text}\n\n`)
        buffer = []
    }
    for (const node of nodes) {
        if (writer.full) return
        if (!isElement(node)) {
            if (node.type === 'text') buffer.push(node)
            continue
        }
        if (isNoise(node)) continue
        const name = node.name
        const heading = /^h([1-6])$/.exec(name)
        if (heading !== null) {
            flush()
            const text = cleanLine(inline(node.children, base))
            if (text !== '') writer.push(`${'#'.repeat(Number(heading[1]))} ${text}\n\n`)
        } else if (name === 'ul' || name === 'ol') {
            flush()
            list(node, base, writer, depth)
            writer.push('\n')
        } else if (name === 'pre') {
            flush()
            const code = textContent(node.children)
            writer.push(`\`\`\`\n${code.replace(/```/g, "'''").trimEnd()}\n\`\`\`\n\n`)
        } else if (name === 'blockquote') {
            flush()
            const inner = new Writer(4_000)
            block(node.children, base, inner, depth)
            const quoted = inner
                .toString()
                .trim()
                .split('\n')
                .map(line => `> ${line}`)
                .join('\n')
            if (quoted.trim() !== '>') writer.push(`${quoted}\n\n`)
        } else if (name === 'table') {
            flush()
            table(node, base, writer)
        } else if (name === 'hr') {
            flush()
            writer.push('---\n\n')
        } else if (blocks.has(name) || name === 'li' || name === 'tr') {
            flush()
            block(node.children, base, writer, depth)
        } else {
            buffer.push(node)
        }
    }
    flush()
}

/** Preformatted text keeps its whitespace. */
function textContent(nodes: readonly Node[]): string {
    let out = ''
    for (const node of nodes) {
        if (node.type === 'text') out += node.data ?? ''
        else if (isElement(node) && !dropped.has(node.name)) out += textContent(node.children)
    }
    return out
}

function list(element: Element, base: URL, writer: Writer, depth: number): void {
    let index = 1
    for (const child of element.children) {
        if (writer.full) return
        if (!isElement(child) || child.name !== 'li') continue
        const nested = child.children.filter(
            node => isElement(node) && (node.name === 'ul' || node.name === 'ol')
        )
        const own = child.children.filter(node => !nested.includes(node))
        const marker = element.name === 'ol' ? `${index++}.` : '-'
        const text = cleanLine(inline(own, base)).replace(/\n/g, ' ')
        if (text !== '') writer.push(`${'  '.repeat(depth)}${marker} ${text}\n`)
        for (const sub of nested) if (isElement(sub)) list(sub, base, writer, depth + 1)
    }
}

function table(element: Element, base: URL, writer: Writer): void {
    const rows: string[][] = []
    const visit = (nodes: readonly Node[]) => {
        for (const node of nodes) {
            if (!isElement(node)) continue
            if (node.name === 'tr')
                rows.push(
                    node.children
                        .filter(
                            cell => isElement(cell) && (cell.name === 'td' || cell.name === 'th')
                        )
                        .map(cell =>
                            cleanLine(inline((cell as Element).children, base))
                                .replace(/\n/g, ' ')
                                .replace(/\|/g, '\\|')
                        )
                )
            else if (node.name !== 'table') visit(node.children)
        }
    }
    visit(element.children)
    const width = Math.max(0, ...rows.map(row => row.length))
    if (width === 0) return
    const line = (row: string[]) =>
        `| ${Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ')} |\n`
    writer.push(line(rows[0]!))
    writer.push(`|${' --- |'.repeat(width)}\n`)
    for (const row of rows.slice(1, 50)) writer.push(line(row))
    writer.push('\n')
}

export interface ReadablePage {
    readonly title: string
    readonly markdown: string
    readonly truncated: boolean
}

/** Markup the converter drops anyway; removed before parsing so it never becomes DOM nodes. */
const inertBlocks = /<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi

/** The parsed prefix: the text kept is at most `limit`, so a longer page only costs memory. */
export const maxParsedHtmlLength = 512 * 1024

/** Converts HTML to Markdown, cut near `limit` characters. */
export function htmlToMarkdown(html: string, baseUrl: string, limit: number): ReadablePage {
    const source = html.replace(inertBlocks, '')
    const document = parseDocument(source.slice(0, maxParsedHtmlLength), {
        decodeEntities: true,
    }) as unknown as Element
    const base = new URL(baseUrl)
    const titleElement = find(document.children, element => element.name === 'title')
    const title = titleElement === undefined ? '' : plain(titleElement.children).slice(0, 200)
    const root =
        find(document.children, element => element.name === 'article') ??
        find(
            document.children,
            element => element.name === 'main' || element.attribs.role === 'main'
        ) ??
        find(document.children, element => element.name === 'body')
    const writer = new Writer(limit)
    block(root === undefined ? document.children : root.children, base, writer, 0)
    const markdown = writer
        .toString()
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    return {
        title,
        markdown: markdown.slice(0, limit),
        truncated: writer.full || source.length > maxParsedHtmlLength,
    }
}
