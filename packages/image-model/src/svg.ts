import type { Size } from './image-document'

/** Longer than this, a drawing is kept as a picture instead. */
export const MAX_SVG_LENGTH = 200_000

/** What a drawing may count once every shape it repeats is drawn. */
const MAX_DRAWN = 50_000
const MAX_DEPTH = 100
/** Rules times shapes: past this, a style sheet costs more than the drawing is worth. */
const MAX_COMPARED = 2_000_000

export interface CleanSvg extends Size {
    readonly svg: string
}

/** What is left of a drawing once cleaned, as a tree. */
export interface SvgNode {
    readonly name: string
    readonly attributes: Map<string, string>
    readonly children: (SvgNode | string)[]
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

/** Reads what `cleanSvg` wrote. Anything else goes through `cleanSvg` first. */
export const readSvg = (clean: string): SvgNode => parse(clean)

function parse(source: string): SvgNode {
    const top: SvgNode = { name: '', attributes: new Map(), children: [] }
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
            const node: SvgNode = { ...readTag(alone ? inner.slice(0, -1) : inner), children: [] }
            parent.children.push(node)
            if (!alone) open.push(node)
            if (open.length > MAX_DEPTH) throw new Unreadable()
        }
    }
    const roots = top.children.filter(child => typeof child !== 'string')
    if (open.length !== 1 || roots.length !== 1 || roots[0]!.name !== 'svg') throw new Unreadable()
    return roots[0]!
}

function clean(node: SvgNode): SvgNode[] {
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
            children: node.children.flatMap((child): (SvgNode | string)[] =>
                typeof child === 'string' ? (TEXTS.has(node.name) ? [child] : []) : clean(child)
            ),
        },
    ]
}

/** What a style may say that an attribute says as well. */
const PRESENTATION = new Set(
    (
        'clip-path clip-rule color display fill fill-opacity fill-rule filter flood-color ' +
        'flood-opacity font-family font-size font-style font-weight letter-spacing marker-end ' +
        'marker-mid marker-start mask opacity stop-color stop-opacity stroke stroke-dasharray ' +
        'stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity ' +
        'stroke-width text-anchor text-decoration visibility word-spacing'
    ).split(' ')
)

type Declarations = readonly (readonly [name: string, value: string])[]

function declarations(css: string): Declarations {
    return css.split(';').flatMap(part => {
        const colon = part.indexOf(':')
        if (colon < 0) return []
        const name = part.slice(0, colon).trim().toLowerCase()
        const value = part
            .slice(colon + 1)
            .replace(/!\s*important/iu, '')
            .trim()
        return value === '' ? [] : [[name, value] as const]
    })
}

interface Rule {
    readonly tag: string | null
    readonly id: string | null
    readonly classes: readonly string[]
    readonly weight: number
    readonly says: Declarations
}

function withoutComments(css: string): string {
    let kept = ''
    let at = 0
    for (;;) {
        const start = css.indexOf('/*', at)
        if (start < 0) return kept + css.slice(at)
        const end = css.indexOf('*/', start + 2)
        kept += css.slice(at, start)
        if (end < 0) return kept
        at = end + 2
    }
}

/** The rules that name shapes one by one, and whether that was all of them. */
function readRules(css: string): { readonly rules: Rule[]; readonly whole: boolean } {
    const rules: Rule[] = []
    let whole = true
    for (const block of withoutComments(css).split('}')) {
        if (block.trim() === '') continue
        const brace = block.indexOf('{')
        // Neither a rule nor one inside another, such as a media query.
        if (brace < 0 || block.includes('{', brace + 1)) {
            whole = false
            continue
        }
        const says = declarations(block.slice(brace + 1))
        if (says.some(([name]) => !PRESENTATION.has(name))) whole = false
        for (const selector of block.slice(0, brace).split(',')) {
            const named = /^([a-z][\w-]*|\*)?((?:[.#][\w-]+)*)$/iu.exec(selector.trim())
            if (named === null || selector.trim() === '') {
                whole = false
                continue
            }
            const marks = named[2]!.match(/[.#][\w-]+/gu) ?? []
            const ids = marks.filter(mark => mark.startsWith('#'))
            const tag = named[1] === undefined || named[1] === '*' ? null : named[1]
            rules.push({
                tag,
                id: ids[0]?.slice(1) ?? null,
                classes: marks.filter(mark => mark.startsWith('.')).map(mark => mark.slice(1)),
                weight: ids.length * 10_000 + (marks.length - ids.length) * 100 + (tag ? 1 : 0),
                says,
            })
        }
    }
    return { rules, whole }
}

/**
 * Writes styles on the shapes they are for. Some renderers read no style sheet, and drawing
 * programs name their colors in one: without this a logo would be black on the phone.
 */
function inlineStyles(root: SvgNode): SvgNode {
    const sheets: string[] = []
    let shapes = 0
    const collect = (node: SvgNode) => {
        shapes += 1
        for (const child of node.children) {
            if (typeof child === 'string') continue
            if (child.name === 'style') sheets.push(child.children.join(''))
            else collect(child)
        }
    }
    collect(root)
    const { rules, whole } = readRules(sheets.join('\n'))
    if (rules.length * shapes > MAX_COMPARED) throw new Unreadable()
    // Sorting keeps the order of equals: the later rule is the one that counts.
    rules.sort((one, other) => one.weight - other.weight)
    const inline = (node: SvgNode): SvgNode => {
        const attributes = new Map(node.attributes)
        const classes = (attributes.get('class') ?? '').split(/\s+/u)
        const apply = (says: Declarations) => {
            for (const [name, value] of says)
                if (PRESENTATION.has(name)) attributes.set(name, value)
        }
        for (const rule of rules)
            if (
                (rule.tag === null || rule.tag === node.name) &&
                (rule.id === null || rule.id === attributes.get('id')) &&
                rule.classes.every(name => classes.includes(name))
            )
                apply(rule.says)
        const own = declarations(attributes.get('style') ?? '')
        apply(own)
        const rest = own.filter(([name]) => !PRESENTATION.has(name))
        if (rest.length === 0) attributes.delete('style')
        else attributes.set('style', rest.map(pair => pair.join(':')).join(';'))
        if (whole) attributes.delete('class')
        return {
            name: node.name,
            attributes,
            children: node.children.flatMap((child): (SvgNode | string)[] => {
                if (typeof child === 'string') return [child]
                if (child.name === 'style') return whole ? [] : [child]
                return [inline(child)]
            }),
        }
    }
    return inline(root)
}

/** The names a shape refers to inside the drawing, by address or in a style. */
export function references(node: SvgNode): string[] {
    const found: string[] = []
    for (const [name, value] of node.attributes) {
        if (name === 'href' || name === 'xlink:href') found.push(value.slice(1))
        for (const match of value.matchAll(/url\(\s*["']?#([^"')\s]+)/giu)) found.push(match[1]!)
    }
    return found
}

/** A few shapes that repeat each other can stand for billions, or never end. */
function refuseEndless(root: SvgNode) {
    const named = new Map<string, SvgNode>()
    const name = (node: SvgNode) => {
        const id = node.attributes.get('id')
        if (id !== undefined && !named.has(id)) named.set(id, node)
        for (const child of node.children) if (typeof child !== 'string') name(child)
    }
    name(root)
    const known = new Map<SvgNode, number>()
    const weigh = (node: SvgNode): number => {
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

export function writeSvg(node: SvgNode): string {
    const attributes = [...node.attributes]
        .map(([name, value]) => ` ${name}="${escape(value)}"`)
        .join('')
    const content = node.children
        .map(child => (typeof child === 'string' ? escape(child) : writeSvg(child)))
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
    // Editors add much that is dropped, but not this much.
    if (source.length > MAX_SVG_LENGTH * 10) return null
    try {
        const root = inlineStyles(clean(parse(source.replace(/^\uFEFF/u, '').trim()))[0]!)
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
        const drawing: SvgNode = { ...root, attributes }
        refuseEndless(drawing)
        const svg = writeSvg(drawing)
        return svg.length > MAX_SVG_LENGTH ? null : { svg, width, height }
    } catch (error) {
        if (error instanceof Unreadable) return null
        throw error
    }
}
