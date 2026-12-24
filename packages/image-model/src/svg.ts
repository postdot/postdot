import type { Size } from './image-document'

/** Longer than this, a drawing is kept as a picture instead. */
export const MAX_SVG_LENGTH = 200_000

/** What a drawing may count once every shape it repeats is drawn. */
const MAX_DRAWN = 50_000
const MAX_DEPTH = 100

export interface CleanSvg extends Size {
    readonly svg: string
}

interface Node {
    readonly name: string
    readonly attributes: Map<string, string>
    readonly children: (Node | string)[]
}

const ELEMENTS = new Set(
    (
        'svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textPath ' +
        'linearGradient radialGradient stop clipPath mask pattern marker title desc style filter ' +
        'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting ' +
        'feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR ' +
        'feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting ' +
        'feSpotLight feTile feTurbulence'
    ).split(' ')
)
/** Their content is drawn, and they say nothing by themselves. */
const WRAPPERS = new Set(['a', 'switch'])
const TEXTS = new Set(['text', 'tspan', 'textPath', 'title', 'desc'])

const ENTITIES: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
}

class Unreadable extends Error {}

function decode(text: string): string {
    return text.replace(/&([^;&\s]{0,12});?/gu, (whole, name: string) => {
        const code = /^#(?:x([\da-f]+)|(\d+))$/iu.exec(name)
        if (code) {
            const point = code[1] ? Number.parseInt(code[1], 16) : Number(code[2])
            if (point > 0x10ffff) throw new Unreadable()
            return String.fromCodePoint(point)
        }
        const known = ENTITIES[name]
        // One a document type would define: what it stands for is unknown.
        if (known === undefined || !whole.endsWith(';')) throw new Unreadable()
        return known
    })
}

const escape = (text: string) =>
    text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')

/** Every address points inside the drawing. Escapes could hide one that does not. */
function safeStyle(css: string): boolean {
    if (/\\|@import|expression\s*\(|javascript:|-moz-binding|behavior\s*:/iu.test(css)) return false
    const addresses = css.match(/url\s*\(/giu)?.length ?? 0
    const inside = css.match(/url\(\s*(["']?)#[^"')\s]+\1\s*\)/giu)?.length ?? 0
    return addresses === inside && !/image-set|src\s*\(/iu.test(css)
}

function keepAttribute(name: string, value: string): boolean {
    if (/^on/iu.test(name) || !/^(?:xlink:href|xml:space|[a-z][\w-]*)$/iu.test(name)) return false
    if (name.startsWith('data-') || name === 'src') return false
    if (name === 'href' || name === 'xlink:href') return /^#[^\s]+$/u.test(value)
    return safeStyle(value)
}

function readTag(source: string): { name: string; attributes: Map<string, string> } {
    const name = /^[\w:.-]+/u.exec(source)?.[0]
    if (name === undefined) throw new Unreadable()
    const attributes = new Map<string, string>()
    const rest = source.slice(name.length)
    const pattern = /\s*([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/uy
    while (pattern.lastIndex < rest.trimEnd().length) {
        const match = pattern.exec(rest)
        if (match === null) throw new Unreadable()
        attributes.set(match[1]!, decode(match[2] ?? match[3] ?? ''))
    }
    return { name: name.replace(/^svg:/u, ''), attributes }
}

/** The end of a tag: a `>` in a quoted value does not close it. */
function tagEnd(source: string, from: number): number {
    let quote = ''
    for (let index = from; index < source.length; index += 1) {
        const character = source[index]!
        if (quote !== '') {
            if (character === quote) quote = ''
        } else if (character === '"' || character === "'") quote = character
        else if (character === '>') return index
    }
    throw new Unreadable()
}

function parse(source: string): Node {
    const top: Node = { name: '', attributes: new Map(), children: [] }
    const open = [top]
    let at = 0
    const after = (mark: string, from: number) => {
        const found = source.indexOf(mark, from)
        if (found < 0) throw new Unreadable()
        return found + mark.length
    }
    while (at < source.length) {
        const parent = open.at(-1)!
        const next = source.indexOf('<', at)
        const text = source.slice(at, next < 0 ? source.length : next)
        if (text.trim() !== '' || TEXTS.has(parent.name)) parent.children.push(decode(text))
        if (next < 0) break
        if (source.startsWith('<!--', next)) at = after('-->', next + 4)
        else if (source.startsWith('<![CDATA[', next)) {
            at = after(']]>', next)
            parent.children.push(source.slice(next + 9, at - 3))
        } else if (source.startsWith('<?', next)) at = after('?>', next)
        else if (source.startsWith('<!', next)) {
            at = after('>', next)
            // It could define entities, which drawings do not need.
            if (source.slice(next, at).includes('[')) throw new Unreadable()
        } else {
            const end = tagEnd(source, next)
            const inner = source.slice(next + 1, end)
            at = end + 1
            if (inner.startsWith('/')) {
                const closed = inner.slice(1).trim().replace(/^svg:/u, '')
                if (open.length === 1 || open.pop()!.name !== closed) throw new Unreadable()
                continue
            }
            const alone = inner.endsWith('/')
            const node: Node = { ...readTag(alone ? inner.slice(0, -1) : inner), children: [] }
            parent.children.push(node)
            if (!alone) open.push(node)
            if (open.length > MAX_DEPTH) throw new Unreadable()
        }
    }
    const roots = top.children.filter(child => typeof child !== 'string')
    if (open.length !== 1 || roots.length !== 1 || roots[0]!.name !== 'svg') throw new Unreadable()
    return roots[0]!
}

function clean(node: Node): Node[] {
    if (WRAPPERS.has(node.name))
        return node.children.flatMap(child => (typeof child === 'string' ? [] : clean(child)))
    if (!ELEMENTS.has(node.name)) return []
    const attributes = new Map(
        [...node.attributes].filter(([name, value]) => keepAttribute(name, value))
    )
    if (node.name === 'style') {
        const css = node.children.filter(child => typeof child === 'string').join('')
        return safeStyle(css) ? [{ name: 'style', attributes: new Map(), children: [css] }] : []
    }
    return [
        {
            name: node.name,
            attributes,
            children: node.children.flatMap((child): (Node | string)[] =>
                typeof child === 'string' ? (TEXTS.has(node.name) ? [child] : []) : clean(child)
            ),
        },
    ]
}

/** What each name inside the drawing refers to, by address or in a style. */
function references(node: Node): string[] {
    const found: string[] = []
    for (const [name, value] of node.attributes) {
        if (name === 'href' || name === 'xlink:href') found.push(value.slice(1))
        for (const match of value.matchAll(/url\(\s*["']?#([^"')\s]+)/giu)) found.push(match[1]!)
    }
    return found
}

/** A few shapes that repeat each other can stand for billions, or never end. */
function refuseEndless(root: Node) {
    const named = new Map<string, Node>()
    const name = (node: Node) => {
        const id = node.attributes.get('id')
        if (id !== undefined && !named.has(id)) named.set(id, node)
        for (const child of node.children) if (typeof child !== 'string') name(child)
    }
    name(root)
    const known = new Map<Node, number>()
    const weigh = (node: Node): number => {
        const before = known.get(node)
        if (before !== undefined) return before
        // Met again before its own weight is known, a shape draws itself.
        known.set(node, Infinity)
        let weight = 1
        for (const child of node.children) if (typeof child !== 'string') weight += weigh(child)
        for (const id of references(node)) {
            const target = named.get(id)
            if (target !== undefined) weight += weigh(target)
        }
        known.set(node, weight)
        return weight
    }
    if (weigh(root) > MAX_DRAWN) throw new Unreadable()
}

function write(node: Node): string {
    const attributes = [...node.attributes]
        .map(([name, value]) => ` ${name}="${escape(value)}"`)
        .join('')
    const content = node.children
        .map(child => (typeof child === 'string' ? escape(child) : write(child)))
        .join('')
    return content === ''
        ? `<${node.name}${attributes}/>`
        : `<${node.name}${attributes}>${content}</${node.name}>`
}

const length = (value: string | undefined): number | null => {
    const read = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*(?:px|pt|pc|mm|cm|in)?\s*$/iu.exec(value ?? '')
    const size = Number(read?.[1])
    return read && size > 0 && Number.isFinite(size) ? size : null
}

/**
 * Keeps what a drawing draws, and nothing that acts: no script, no event, no address outside
 * itself, no picture or page in it. Null when it is not a drawing that can be read whole.
 * Cleaning twice gives the same.
 */
export function cleanSvg(source: string): CleanSvg | null {
    try {
        const root = clean(parse(source.replace(/^\uFEFF/u, '').trim()))[0]!
        const given = root.attributes
            .get('viewBox')
            ?.trim()
            .split(/[\s,]+/u)
            .map(Number)
        const view =
            given?.length === 4 && given.every(Number.isFinite) && given[2]! > 0 && given[3]! > 0
                ? given
                : null
        const width = length(root.attributes.get('width')) ?? view?.[2]
        const height = length(root.attributes.get('height')) ?? view?.[3]
        if (width === undefined || height === undefined) return null
        const attributes = new Map([
            ['xmlns', 'http://www.w3.org/2000/svg'],
            ['xmlns:xlink', 'http://www.w3.org/1999/xlink'],
            ...[...root.attributes].filter(([name]) => !/^(?:xmlns|x|y|id)$/u.test(name)),
            ['width', String(width)],
            ['height', String(height)],
            ['viewBox', (view ?? [0, 0, width, height]).join(' ')],
        ])
        const drawing: Node = { ...root, attributes }
        refuseEndless(drawing)
        const svg = write(drawing)
        return svg.length > MAX_SVG_LENGTH ? null : { svg, width, height }
    } catch (error) {
        if (error instanceof Unreadable) return null
        throw error
    }
}
