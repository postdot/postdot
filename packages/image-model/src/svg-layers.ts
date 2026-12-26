import { hasEffects } from './effects'
import { FONTS } from './fonts'
import { fromLocal, intersects, type Bounds, type Point } from './geometry'
import {
    createShape,
    createText,
    createVector,
    layerId,
    MAX_FONT_SIZE,
    MAX_GROUP_DEPTH,
    MAX_LAYERS,
    MAX_NAME,
    MAX_PATH_POINTS,
    MAX_PATH_REACH,
    MIN_FONT_SIZE,
    type ImageDocument,
    type Layer,
    type LayerGroup,
    type PathPoint,
    type Size,
    type VectorLayer,
} from './image-document'
import { cornerPoint, PATH_MITER, pathBounds, pathOf, roundedOutline } from './path'
import { cleanSvg, readSvg, references, writeSvg, type SvgNode } from './svg'
import { readColor, withAlpha } from './svg-color'
import { readContours, writeContour, type Contour } from './svg-path'

/**
 * Takes a drawing apart into layers that can be changed one by one, and that look as it did.
 * What the editor has no layer for, such as a gradient or a hole, stays a drawing of its own,
 * just as large as what it shows.
 */

/** More shapes than this are not worth taking apart. */
const MAX_SHAPES = 2_000
/** Comparing more of them with one another costs too much. */
const MAX_COMPARED = 200

type Matrix = readonly [number, number, number, number, number, number]
type Look = ReadonlyMap<string, string>

/** Where a shape comes from: the groups around it, the widest first. */
interface Source {
    readonly around: readonly SvgNode[]
    readonly node: SvgNode
}

interface Piece {
    /** Null when it has to stay a drawing. */
    readonly layer: Layer | null
    readonly sources: readonly Source[]
    /** The groups it is in. */
    readonly around: readonly SvgNode[]
    /** On the page, as if the drawing was not turned. */
    readonly bounds: Bounds
}

interface State {
    readonly matrix: Matrix
    readonly look: Look
    readonly opacity: number
    readonly around: readonly SvgNode[]
}

class TooMuch extends Error {}

// ---------------------------------------------------------------------------
// Reading attributes

const times = (one: Matrix, other: Matrix): Matrix => [
    one[0] * other[0] + one[2] * other[1],
    one[1] * other[0] + one[3] * other[1],
    one[0] * other[2] + one[2] * other[3],
    one[1] * other[2] + one[3] * other[3],
    one[0] * other[4] + one[2] * other[5] + one[4],
    one[1] * other[4] + one[3] * other[5] + one[5],
]
const mapPoint = ([a, b, c, d, e, f]: Matrix, { x, y }: Point): Point => ({
    x: a * x + c * y + e,
    y: b * x + d * y + f,
})
/** How it stretches each axis, and whether they stay square to one another. */
function stretch([a, b, c, d]: Matrix) {
    const [across, down] = [Math.hypot(a, b), Math.hypot(c, d)]
    const square = Math.abs(a * c + b * d) <= 1e-6 * across * down
    return {
        across,
        down,
        /** Turned and stretched, but neither slanted nor mirrored. */
        placed: square && a * d - b * c > 0,
        /** A line keeps one width whichever way it goes. */
        even: square && Math.abs(across - down) <= 1e-3 * Math.max(across, down),
    }
}

function readTransform(written: string | undefined): Matrix | null {
    let matrix: Matrix = [1, 0, 0, 1, 0, 0]
    let rest = written?.trim() ?? ''
    while (rest !== '') {
        const step = /^([a-z]+)\s*\(([^()]*)\)[\s,]*/iu.exec(rest)
        if (step === null) return null
        rest = rest.slice(step[0].length)
        const values = step[2]!
            .trim()
            .split(/[\s,]+/u)
            .map(Number)
        if (!values.every(Number.isFinite)) return null
        const [x, y] = values
        const angle = (x! * Math.PI) / 180
        const kind = `${step[1]}${values.length}`
        let next: Matrix
        if (kind === 'matrix6') next = values as unknown as Matrix
        else if (kind === 'translate1' || kind === 'translate2') next = [1, 0, 0, 1, x!, y ?? 0]
        else if (kind === 'scale1' || kind === 'scale2') next = [x!, 0, 0, y ?? x!, 0, 0]
        else if (kind === 'rotate1' || kind === 'rotate3') {
            const [cx, cy] = [values[1] ?? 0, values[2] ?? 0]
            const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
            next = [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy]
        } else if (kind === 'skewX1') next = [1, 0, Math.tan(angle), 1, 0, 0]
        else if (kind === 'skewY1') next = [1, Math.tan(angle), 0, 1, 0, 0]
        else return null
        matrix = times(matrix, next)
    }
    return matrix
}

/** A length in the units of the drawing. NaN when it is written in another one. */
function lengthOf(written: string | undefined, fallback: number, whole = NaN): number {
    if (written === undefined) return fallback
    const read = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|%)?\s*$/iu.exec(written)
    if (read === null) return NaN
    return read[2] === '%' ? (Number(read[1]) / 100) * whole : Number(read[1])
}

function shareOf(written: string | undefined): number {
    const read = lengthOf(written, 1, 1)
    return Number.isNaN(read) ? 1 : Math.min(1, Math.max(0, read))
}

/** What a group says for all that is in it. */
const INHERITED = new Set(
    (
        'color fill fill-opacity fill-rule font-family font-size font-style font-weight stroke ' +
        'stroke-dasharray stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity ' +
        'stroke-width text-anchor visibility marker-start marker-mid marker-end paint-order'
    ).split(' ')
)

function lookOf(node: SvgNode, from: Look): Look {
    const own = [...node.attributes].filter(
        ([name, value]) => INHERITED.has(name) && value.trim() !== 'inherit'
    )
    return own.length === 0 ? from : new Map([...from, ...own])
}

const isSet = (value: string | undefined) => value !== undefined && value.trim() !== 'none'

function namesOf(root: SvgNode): ReadonlyMap<string, SvgNode> {
    const named = new Map<string, SvgNode>()
    const read = (node: SvgNode) => {
        const id = node.attributes.get('id')
        if (id !== undefined && !named.has(id)) named.set(id, node)
        for (const child of node.children) if (typeof child !== 'string') read(child)
    }
    read(root)
    return named
}

/** What changes how a whole element looks once it is drawn. */
const FINISHES = ['clip-path', 'mask', 'filter', 'style', 'vector-effect', 'mix-blend-mode']
const isFinished = ({ attributes }: SvgNode) => FINISHES.some(name => isSet(attributes.get(name)))

const HIDDEN = new Set(
    'defs symbol title desc style linearGradient radialGradient stop clipPath mask pattern marker filter'.split(
        ' '
    )
)

/** The name someone gave it, unless a program numbered it. */
function nameOf(node: SvgNode): string | null {
    const title = node.children.find(child => typeof child !== 'string' && child.name === 'title')
    const written =
        typeof title === 'object'
            ? title.children.filter(child => typeof child === 'string').join('')
            : (node.attributes.get('id') ?? '')
    const words = written
        .replace(/([a-z])([A-Z])/gu, '$1 $2')
        .replace(/[\s_-]+/gu, ' ')
        .trim()
        .toLowerCase()
        .slice(0, MAX_NAME)
    if (/^(?:g|svg|path|rect|circle|ellipse|group|layer|shape)?[\s\d]*$/u.test(words)) return null
    return words[0]!.toUpperCase() + words.slice(1)
}

// ---------------------------------------------------------------------------
// Shapes

/** The outline of a shape in its own units, or null when it cannot be known here. */
function contoursOf({ name, attributes }: SvgNode, view: Size): Contour[] | null {
    const across = (key: string, or = 0) => lengthOf(attributes.get(key), or, view.width)
    const down = (key: string, or = 0) => lengthOf(attributes.get(key), or, view.height)
    if (name === 'path') return readContours(attributes.get('d') ?? '')
    if (name === 'line')
        return [
            {
                points: [
                    cornerPoint({ x: across('x1'), y: down('y1') }),
                    cornerPoint({ x: across('x2'), y: down('y2') }),
                ],
                closed: false,
            },
        ]
    if (name === 'polyline' || name === 'polygon') {
        const numbers = (attributes.get('points') ?? '')
            .trim()
            .split(/[\s,]+/u)
            .map(Number)
        if (numbers.length < 4) return []
        if (numbers.length % 2 === 1) return null
        const points = Array.from({ length: numbers.length / 2 }, (_, index) =>
            cornerPoint({ x: numbers[index * 2]!, y: numbers[index * 2 + 1]! })
        )
        return [{ points, closed: name === 'polygon' }]
    }
    const box = boxOf({ name, attributes, children: [] }, view)
    if (box === null) return null
    if (!(box.width > 0 && box.height > 0)) return []
    const { x, y, width, height } = box
    const points =
        box.across > 0 && box.down > 0
            ? roundedOutline(width, height, box.across, box.down)
            : [
                  { x: 0, y: 0 },
                  { x: width, y: 0 },
                  { x: width, y: height },
                  { x: 0, y: height },
              ].map(cornerPoint)
    return [
        {
            points: points.map(point => ({ ...point, x: point.x + x, y: point.y + y })),
            closed: true,
        },
    ]
}

/** A rectangle, a circle or an ellipse, and how far its corners are rounded. */
function boxOf(
    { name, attributes }: SvgNode,
    view: Size
): (Bounds & { readonly across: number; readonly down: number }) | null {
    const across = (key: string, or = 0) => lengthOf(attributes.get(key), or, view.width)
    const down = (key: string, or = 0) => lengthOf(attributes.get(key), or, view.height)
    if (name === 'rect') {
        const [width, height] = [across('width'), down('height')]
        const [rx, ry] = [across('rx', NaN), down('ry', NaN)]
        return {
            x: across('x'),
            y: down('y'),
            width,
            height,
            across: Math.min(Number.isNaN(rx) ? ry || 0 : rx, width / 2),
            down: Math.min(Number.isNaN(ry) ? rx || 0 : ry, height / 2),
        }
    }
    if (name !== 'circle' && name !== 'ellipse') return null
    const radius = lengthOf(
        attributes.get('r'),
        0,
        Math.hypot(view.width, view.height) / Math.SQRT2
    )
    const [rx, ry] = name === 'circle' ? [radius, radius] : [across('rx'), down('ry')]
    return {
        x: across('cx') - rx,
        y: down('cy') - ry,
        width: 2 * rx,
        height: 2 * ry,
        across: rx,
        down: ry,
    }
}

const mapContour = (matrix: Matrix, { points, closed }: Contour): Contour => ({
    closed,
    points: points.map((point): PathPoint => {
        const at = mapPoint(matrix, point)
        const handle = (pull: Point | null) =>
            pull && {
                x: matrix[0] * pull.x + matrix[2] * pull.y,
                y: matrix[1] * pull.x + matrix[3] * pull.y,
            }
        return { ...at, in: handle(point.in), out: handle(point.out) }
    }),
})

const union = (list: readonly Bounds[]): Bounds => {
    const x = Math.min(...list.map(item => item.x))
    const y = Math.min(...list.map(item => item.y))
    return {
        x,
        y,
        width: Math.max(...list.map(item => item.x + item.width)) - x,
        height: Math.max(...list.map(item => item.y + item.height)) - y,
    }
}

const grown = ({ x, y, width, height }: Bounds, by: number): Bounds => ({
    x: x - by,
    y: y - by,
    width: width + by * 2,
    height: height + by * 2,
})

const isReal = ({ x, y, width, height }: Bounds) =>
    [x, y, x + width, y + height].every(value => Math.abs(value) < MAX_PATH_REACH)

/** Two of them share some of the page: drawn at once or one after the other, they differ. */
function meet(list: readonly Bounds[]): boolean {
    if (list.length > MAX_COMPARED) return true
    return list.some((one, index) => list.slice(index + 1).some(other => intersects(one, other)))
}

interface Paint {
    /** Undefined when it is not one color. */
    readonly fill: string | null | undefined
    readonly stroke: string | null | undefined
    readonly strokeWidth: number
}

function paintOf(look: Look): Paint {
    const current = readColor(look.get('color') ?? '#000000', '#000000') ?? null
    const color = (name: 'fill' | 'stroke', or: string) => {
        const read = readColor(look.get(name) ?? or, current)
        return read && withAlpha(read, shareOf(look.get(`${name}-opacity`)))
    }
    const strokeWidth = lengthOf(look.get('stroke-width'), 1)
    return {
        fill: color('fill', '#000000'),
        stroke: strokeWidth === 0 ? null : color('stroke', 'none'),
        strokeWidth,
    }
}

// ---------------------------------------------------------------------------
// Taking apart

function take(root: SvgNode, view: Bounds, onPage: Matrix, all: Bounds): Piece[] {
    const named = namesOf(root)
    let seen = 0

    const kept = (node: SvgNode, around: readonly SvgNode[], bounds: Bounds): Piece => ({
        layer: null,
        sources: [{ around, node }],
        around,
        bounds: isReal(bounds) ? bounds : all,
    })

    function visit(node: SvgNode, from: State): Piece[] {
        seen += 1
        if (seen > MAX_SHAPES) throw new TooMuch()
        const { attributes } = node
        if (HIDDEN.has(node.name) || attributes.get('display')?.trim() === 'none') return []
        const own = readTransform(attributes.get('transform'))
        const look = lookOf(node, from.look)
        const opacity = from.opacity * shareOf(attributes.get('opacity'))
        if (opacity === 0) return []
        if (own === null || node.name === 'svg') return [kept(node, from.around, all)]
        const state: State = { ...from, matrix: times(from.matrix, own), look, opacity }
        if (node.name === 'use') return visitUse(node, from)
        if (node.name === 'g') return visitGroup(node, state, from.around)
        if (look.get('visibility') === 'hidden' || look.get('visibility') === 'collapse') return []
        if (node.name === 'text') return visitText(node, state)
        return visitShape(node, state)
    }

    /** What a use repeats, as a group in its place. */
    function visitUse(node: SvgNode, from: State): Piece[] {
        const id = (node.attributes.get('href') ?? node.attributes.get('xlink:href'))?.slice(1)
        const target = id === undefined ? undefined : named.get(id)
        if (target === undefined) return []
        const x = lengthOf(node.attributes.get('x'), 0, view.width)
        const y = lengthOf(node.attributes.get('y'), 0, view.height)
        const sized = target.name === 'svg' || target.attributes.has('viewBox')
        if (sized || !Number.isFinite(x + y)) return [kept(node, from.around, all)]
        const moved = `${node.attributes.get('transform') ?? ''} translate(${x} ${y})`.trim()
        const attributes = new Map([
            ...[...node.attributes].filter(
                ([key]) => !/^(?:x|y|width|height|href|xlink:href)$/u.test(key)
            ),
            ['transform', moved] as const,
        ])
        const repeated = target.name === 'symbol' ? { ...target, name: 'g' } : target
        return visit({ name: 'g', attributes, children: [repeated] }, from)
    }

    function visitGroup(node: SvgNode, state: State, outside: readonly SvgNode[]): Piece[] {
        const around = [...outside, node]
        const pieces = node.children.flatMap(child =>
            typeof child === 'string' ? [] : visit(child, { ...state, around })
        )
        if (pieces.length === 0) return []
        const own = shareOf(node.attributes.get('opacity'))
        const whole =
            isFinished(node) ||
            // Seen through as one, its parts would show through each other.
            (own < 1 && meet(pieces.map(({ bounds }) => bounds)))
        if (!whole) return pieces
        const spreads = isSet(node.attributes.get('filter'))
        return [kept(node, outside, spreads ? all : union(pieces.map(({ bounds }) => bounds)))]
    }

    function visitShape(node: SvgNode, { matrix, look, opacity, around }: State): Piece[] {
        const contours = contoursOf(node, view)
        if (contours === null) return [kept(node, around, all)]
        if (contours.length === 0) return []
        const paint = paintOf(look)
        if (paint.fill === null && paint.stroke === null) return []
        const { across, down, placed, even } = stretch(matrix)
        const strokeWidth = paint.stroke === null ? 0 : paint.strokeWidth * Math.max(across, down)
        const join = look.get('stroke-linejoin')?.trim() ?? 'miter'
        const cap = look.get('stroke-linecap')?.trim() ?? 'butt'
        const outlines = contours.map(contour => mapContour(matrix, contour))
        const reach = (strokeWidth / 2) * (join === 'miter' ? PATH_MITER : Math.SQRT2)
        const boxes = outlines.map(({ points, closed }) =>
            grown(pathBounds(points, closed), Number.isNaN(reach) ? 0 : reach)
        )
        const bounds = union(boxes)
        const spreads =
            isSet(node.attributes.get('filter')) ||
            ['marker-start', 'marker-mid', 'marker-end'].some(key => isSet(look.get(key)))
        if (spreads || Number.isNaN(strokeWidth)) return [kept(node, around, all)]
        const miter = lengthOf(look.get('stroke-miterlimit'), PATH_MITER)
        const strokeKept =
            paint.stroke === null ||
            (even &&
                !isSet(look.get('stroke-dasharray')) &&
                (join === 'round' || (join === 'miter' && miter === PATH_MITER)) &&
                (cap === 'round' || cap === 'butt' || cap === 'square'))
        const plain =
            !isFinished(node) &&
            isReal(bounds) &&
            strokeKept &&
            !isSet(look.get('paint-order')?.replace('normal', 'none'))
        const { fill, stroke } = paint
        if (!plain || fill === undefined || stroke === undefined)
            return [kept(node, around, bounds)]
        const alone = { around, sources: [{ around, node }], bounds }
        const shared = { name: nameOf(node), opacity, strokeWidth }
        const box = boxOf(node, view)
        const square = join === 'miter' || node.name !== 'rect'
        const radius = box === null ? 0 : box.across * across
        if (
            box !== null &&
            placed &&
            square &&
            (node.name !== 'rect' || Math.abs(radius - box.down * down) < 0.01)
        ) {
            const layer = createShape(node.name === 'rect' ? 'rect' : 'ellipse', '#000000', {
                ...shared,
                ...mapPoint(matrix, box),
                width: box.width * across,
                height: box.height * down,
                rotation: (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI,
                radius: node.name === 'rect' ? radius : 0,
                fill,
                stroke,
            })
            return [{ ...alone, layer }]
        }
        if (outlines.length > 1)
            return visitContours(node, contours, boxes, fill, stroke, alone, {
                matrix,
                look,
                opacity,
                around,
            })
        const [outline] = outlines
        const round = look.get('fill-rule')?.trim() !== 'evenodd' || fill === null
        if (outline!.points.length > MAX_PATH_POINTS || (!round && !isSimple(outline!)))
            return [kept(node, around, bounds)]
        const layer = pathOf(outline!.points, outline!.closed, {
            ...shared,
            fill,
            stroke,
            cap: cap as 'round' | 'butt' | 'square',
            join: join as 'round' | 'miter',
        })
        return [{ ...alone, layer }]
    }

    /** A path of several stretches is several paths, unless one is a hole in another. */
    function visitContours(
        node: SvgNode,
        contours: readonly Contour[],
        boxes: readonly Bounds[],
        fill: string | null,
        stroke: string | null,
        { bounds }: Pick<Piece, 'bounds'>,
        { look, opacity, around, matrix }: State
    ): Piece[] {
        const solid = opacity === 1 && (stroke === null || stroke.length === 7)
        if ((fill !== null || !solid) && meet(boxes)) return [kept(node, around, bounds)]
        const { attributes } = node
        const own = [...attributes].filter(([key]) => key !== 'id' && key !== 'd')
        const id = attributes.get('id')
        const group: SvgNode = {
            name: 'g',
            attributes: new Map(id === undefined ? [] : [['id', id]]),
            children: contours.map(contour => ({
                name: 'path',
                attributes: new Map([...own, ['d', writeContour(contour)]]),
                children: [],
            })),
        }
        const inside = { matrix, look, opacity, around: [...around, group] }
        return group.children.flatMap(child => {
            seen += 1
            if (seen > MAX_SHAPES) throw new TooMuch()
            return visitShape(child as SvgNode, inside)
        })
    }

    function visitText(node: SvgNode, { matrix, look, opacity, around }: State): Piece[] {
        const { attributes, children } = node
        const words = children.filter(child => typeof child === 'string').join('')
        const text = words.replace(/\s+/gu, ' ').trim()
        const nested = children.some(child => typeof child !== 'string')
        if (text === '' && !nested) return []
        const x = lengthOf(attributes.get('x'), 0, view.width)
        const y = lengthOf(attributes.get('y'), 0, view.height)
        const size = lengthOf(look.get('font-size'), 16)
        const { fill, stroke } = paintOf(look)
        const { across, placed, even } = stretch(matrix)
        const fontSize = size * across
        const plain =
            !nested &&
            !isFinished(node) &&
            placed &&
            even &&
            stroke === null &&
            fill !== undefined &&
            Number.isFinite(x + y) &&
            fontSize >= MIN_FONT_SIZE &&
            fontSize <= MAX_FONT_SIZE &&
            !['dx', 'dy', 'rotate', 'textLength', 'writing-mode'].some(key => attributes.has(key))
        if (!plain) return [kept(node, around, all)]
        if (fill === null) return []
        const anchor = look.get('text-anchor')?.trim()
        const share = anchor === 'middle' ? 0.5 : anchor === 'end' ? 1 : 0
        // Its letters are measured later: this is only about where they go.
        const wide = text.length * size * 0.6
        const box: Contour = {
            closed: true,
            points: [
                { x: x - wide * share, y: y - size },
                { x: x + wide * (1 - share), y: y - size },
                { x: x + wide * (1 - share), y: y + size * 0.3 },
                { x: x - wide * share, y: y + size * 0.3 },
            ].map(cornerPoint),
        }
        const layer = createText({
            name: nameOf(node),
            text,
            opacity,
            color: fill,
            fontSize,
            ...typeOf(look, text),
            align: anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left',
            rotation: (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI,
            // An SVG gives the line the letters stand on, and a layer the top of their box.
            ...mapPoint(matrix, { x, y: y - size * 0.92 }),
        })
        const bounds = pathBounds(mapContour(matrix, box).points, true)
        return [{ layer, around, sources: [{ around, node }], bounds }]
    }

    const start: State = { matrix: onPage, look: lookOf(root, new Map()), opacity: 1, around: [] }
    return root.children.flatMap(child => (typeof child === 'string' ? [] : visit(child, start)))
}

/** Whether a straight outline never crosses itself: both ways of filling it are then the same. */
function isSimple({ points }: Contour): boolean {
    if (points.length > MAX_COMPARED || points.some(point => point.in ?? point.out)) return false
    const side = (a: Point, b: Point, c: Point) =>
        Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
    const at = (index: number) => points[index % points.length]!
    return !points.some((a, one) =>
        points.some((c, other) => {
            if (other <= one + 1 || (one === 0 && other === points.length - 1)) return false
            const [b, d] = [at(one + 1), at(other + 1)]
            return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)
        })
    )
}

/** The face of the editor nearest to the one asked for. */
function typeOf(look: Look, text: string) {
    const family = (look.get('font-family') ?? '').toLowerCase()
    const known = FONTS.find(({ name }) => family.includes(name.toLowerCase()))
    const weight = look.get('font-weight')?.trim() ?? '400'
    const typeface =
        known?.id ??
        (/\p{Script=Arabic}/u.test(text)
            ? 'arabic'
            : /mono|courier|consol/u.test(family)
              ? 'mono'
              : /(?<!sans-)serif|times/u.test(family)
                ? 'serif'
                : 'inter')
    return {
        typeface,
        weight: weight === 'bold' ? 700 : Number(weight) || 400,
        italic: /italic|oblique/u.test(look.get('font-style') ?? ''),
    }
}

// ---------------------------------------------------------------------------
// Putting on the page

/** The groups two shapes are both in. */
function common(one: readonly SvgNode[], other: readonly SvgNode[]): readonly SvgNode[] {
    const end = one.findIndex((node, index) => node !== other[index])
    return end === -1 ? one : one.slice(0, end)
}

/** Joins neighbors until there is room for all: the smallest first, and those of one group. */
function fitting(pieces: Piece[], room: number): Piece[] {
    const list = [...pieces]
    const cost = (index: number) => {
        const [one, other] = [list[index]!, list[index + 1]!]
        const { width, height } = union([one.bounds, other.bounds])
        const apart = one.around.at(-1) === other.around.at(-1) ? 1 : 4
        const written = one.layer?.kind === 'text' || other.layer?.kind === 'text' ? 100 : 1
        return (width + 1) * (height + 1) * apart * written
    }
    const costs = list.slice(1).map((_, index) => cost(index))
    while (list.length > Math.max(1, room)) {
        let least = 0
        for (let index = 1; index < costs.length; index += 1)
            if (costs[index]! < costs[least]!) least = index
        const [one, other] = [list[least]!, list[least + 1]!]
        list.splice(least, 2, {
            layer: null,
            sources: [...one.sources, ...other.sources],
            around: common(one.around, other.around),
            bounds: union([one.bounds, other.bounds]),
        })
        costs.splice(least, 1)
        if (least > 0) costs[least - 1] = cost(least - 1)
        if (least < costs.length) costs[least] = cost(least)
    }
    return list
}

/** A drawing of its own with these shapes, cut to the part of the page it covers. */
function drawingOf(
    { sources }: Piece,
    root: SvgNode,
    named: ReadonlyMap<string, SvgNode>,
    box: Bounds,
    onPage: Matrix
): string | null {
    const shapes = sources.map(({ around, node }) =>
        around.reduceRight<SvgNode>(
            (inside, { name, attributes }) => ({ name, attributes, children: [inside] }),
            node
        )
    )
    const needed = new Set<SvgNode>()
    const need = (node: SvgNode) => {
        for (const id of references(node)) {
            const target = named.get(id)
            if (target === undefined || needed.has(target)) continue
            needed.add(target)
            need(target)
        }
        for (const child of node.children) if (typeof child !== 'string') need(child)
    }
    shapes.forEach(need)
    const inherited = [...root.attributes].filter(([name]) => INHERITED.has(name))
    const view = [
        (box.x - onPage[4]) / onPage[0],
        (box.y - onPage[5]) / onPage[3],
        box.width / onPage[0],
        box.height / onPage[3],
    ]
    const drawn = writeSvg({
        name: 'svg',
        attributes: new Map([
            ...inherited,
            ['width', String(box.width)],
            ['height', String(box.height)],
            ['viewBox', view.map(value => String(Math.round(value * 1e6) / 1e6)).join(' ')],
            ['preserveAspectRatio', 'none'],
        ]),
        children: [
            ...(needed.size === 0
                ? []
                : [{ name: 'defs', attributes: new Map(), children: [...needed] }]),
            ...shapes,
        ],
    })
    return cleanSvg(drawn)?.svg ?? null
}

/** The part of the page a drawing may show in. What is past the edge of the page is cut anyway. */
function windowOf({ x, y, width, height, rotation }: VectorLayer, page: Size): Bounds {
    const turned = rotation !== 0
    const left = turned || x > 0.5 ? x : -MAX_PATH_REACH
    const top = turned || y > 0.5 ? y : -MAX_PATH_REACH
    const right = turned || x + width < page.width - 0.5 ? x + width : MAX_PATH_REACH
    const bottom = turned || y + height < page.height - 0.5 ? y + height : MAX_PATH_REACH
    return { x: left, y: top, width: right - left, height: bottom - top }
}

const within = (inner: Bounds, outer: Bounds) =>
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5

/** The common part of two boxes, on whole pixels. */
function cut(one: Bounds, other: Bounds): Bounds {
    const x = Math.floor(Math.max(one.x, other.x) + 0.01)
    const y = Math.floor(Math.max(one.y, other.y) + 0.01)
    return {
        x,
        y,
        width: Math.ceil(Math.min(one.x + one.width, other.x + other.width) - 0.01) - x,
        height: Math.ceil(Math.min(one.y + one.height, other.y + other.height) - 0.01) - y,
    }
}

/** From the units of the drawing to the page, as an SVG is fitted in its box. */
function placeOf(root: SvgNode, view: Bounds, layer: VectorLayer): Matrix | null {
    const width = lengthOf(root.attributes.get('width'), view.width)
    const height = lengthOf(root.attributes.get('height'), view.height)
    const fit = root.attributes.get('preserveAspectRatio')?.trim() ?? 'xMidYMid meet'
    let [across, down] = [width / view.width, height / view.height]
    let [x, y] = [0, 0]
    if (fit !== 'none') {
        if (!/^xMidYMid(?:\s+meet)?$/u.test(fit) && Math.abs(across / down - 1) > 1e-3) return null
        across = Math.min(across, down)
        down = across
        x = (width - view.width * across) / 2
        y = (height - view.height * down) / 2
    }
    const [wide, high] = [layer.width / width, layer.height / height]
    return [
        across * wide,
        0,
        0,
        down * high,
        layer.x + (x - view.x * across) * wide,
        layer.y + (y - view.y * down) * high,
    ]
}

/**
 * The layers a drawing is made of, bottom first and in groups as it was, or null when it does not
 * come apart. Texts have no width yet: whoever draws them measures them.
 */
export function vectorLayers(
    layer: VectorLayer,
    page: Size,
    room: number = MAX_LAYERS
): Layer[] | null {
    const root = readSvg(layer.svg)
    const numbers = root.attributes.get('viewBox')?.split(' ').map(Number) ?? []
    const view = { x: numbers[0]!, y: numbers[1]!, width: numbers[2]!, height: numbers[3]! }
    const onPage = numbers.length === 4 ? placeOf(root, view, layer) : null
    const styled = root.children.some(child => typeof child !== 'string' && child.name === 'style')
    const whole =
        styled ||
        room < 1 ||
        layer.opacity < 1 ||
        hasEffects(layer) ||
        ['clip-path', 'mask', 'filter', 'opacity', 'transform'].some(name =>
            isSet(root.attributes.get(name))
        )
    if (whole || onPage === null || !onPage.every(Number.isFinite)) return null
    const open = windowOf(layer, page)
    const all: Bounds = { x: layer.x, y: layer.y, width: layer.width, height: layer.height }
    let pieces: Piece[]
    try {
        pieces = take(root, view, onPage, all)
    } catch (error) {
        if (error instanceof TooMuch) return null
        throw error
    }
    pieces = pieces
        .filter(({ bounds }) => intersects(bounds, open))
        .map(piece => (within(piece.bounds, open) ? piece : { ...piece, layer: null }))
    pieces = fitting(pieces, room)
    if (pieces.length === 0 || (pieces.length === 1 && pieces[0]!.layer === null)) return null

    const named = namesOf(root)
    const { groups, names } = groupsFor(pieces, layer)
    const made: Layer[] = []
    for (const [index, piece] of pieces.entries()) {
        let next = piece.layer
        if (next === null) {
            const box = cut(piece.bounds, open)
            if (box.width < 1 || box.height < 1) continue
            const svg = drawingOf(piece, root, named, box, onPage)
            if (svg === null) return null
            const only = piece.sources.length === 1 ? nameOf(piece.sources[0]!.node) : null
            next = createVector(svg, box, { ...box, name: only })
        }
        const corner = { x: next.x - layer.x, y: next.y - layer.y }
        made.push({
            ...next,
            ...fromLocal(layer, corner),
            rotation: next.rotation + layer.rotation,
            name: next.name ?? names[index]!,
            groups: groups[index]!,
            hidden: layer.hidden,
        })
    }
    return made
}

/** The groups of the drawing that hold more than one thing, inside one for the whole of it. */
function groupsFor(pieces: readonly Piece[], layer: VectorLayer) {
    const sizes = new Map<SvgNode, number>()
    for (const { around } of pieces)
        for (const node of around) sizes.set(node, (sizes.get(node) ?? 0) + 1)
    const known = new Map<SvgNode, LayerGroup>()
    const all: LayerGroup = { id: layerId(), name: layer.name }
    /** A group with one thing in it says what that thing is. */
    const names = pieces.map(({ around }) =>
        around
            .filter(node => sizes.get(node) === 1)
            .map(nameOf)
            .reduce<string | null>((outer, name) => name ?? outer, null)
    )
    const groups = pieces.map(({ around }): LayerGroup[] => {
        let last = pieces.length
        const own = around.filter(node => {
            const size = sizes.get(node)!
            if (size < 2 || size === last) return false
            last = size
            return true
        })
        return [
            ...layer.groups,
            ...(pieces.length > 1 ? [all] : []),
            ...own.map(node => {
                const group = known.get(node) ?? { id: layerId(), name: nameOf(node) }
                known.set(node, group)
                return group
            }),
        ].slice(0, MAX_GROUP_DEPTH)
    })
    return { groups, names }
}

const lastAsked = new Map<string, boolean>()

/** Whether it is worth offering: asked at every move of a layer, it is only worked out once. */
export function canSplit({ page, layers }: ImageDocument, layer: Layer): boolean {
    if (layer.kind !== 'vector' || layer.opacity < 1 || hasEffects(layer)) return false
    if (layers.length >= MAX_LAYERS) return false
    const known = lastAsked.get(layer.svg)
    if (known !== undefined) return known
    const comes = vectorLayers(layer, page) !== null
    if (lastAsked.size > 100) lastAsked.clear()
    lastAsked.set(layer.svg, comes)
    return comes
}

/** The document with a drawing taken apart where it was, or null when it stays as it is. */
export function splitVector(
    document: ImageDocument,
    id: string
): { readonly document: ImageDocument; readonly ids: readonly string[] } | null {
    const index = document.layers.findIndex(layer => layer.id === id)
    const layer = document.layers[index]
    if (layer?.kind !== 'vector') return null
    const room = MAX_LAYERS - document.layers.length + 1
    const made = vectorLayers(layer, document.page, room)
    if (made === null || made.length === 0) return null
    const layers = [...document.layers]
    layers.splice(index, 1, ...made)
    return { document: { ...document, layers }, ids: made.map(item => item.id) }
}
