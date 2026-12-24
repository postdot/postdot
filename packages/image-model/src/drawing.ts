import { fromLocal, toLocal, type Bounds, type Point } from './geometry'
import {
    createDrawing,
    MAX_LAYERS,
    MAX_STROKE_POINTS,
    MAX_STROKES,
    type DrawingLayer,
    type ImageDocument,
    type Layer,
    type Size,
    type Stroke,
    type StrokeTool,
} from './image-document'

/**
 * Drawing by hand. A drawing keeps its strokes, not their pixels: it stays sharp at any size,
 * and the eraser is one more stroke, which removes what the ones before it left.
 */

/** What a path is written with: a canvas has these, and Skia has the same under other names. */
export interface PathPen {
    moveTo: (x: number, y: number) => void
    lineTo: (x: number, y: number) => void
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => void
    closePath: () => void
}

interface Dab extends Point {
    /** Share of the full width of the brush. */
    readonly press: number
}

function dabsOf({ points }: Stroke): Dab[] {
    const dabs: Dab[] = []
    for (let at = 0; at + 2 < points.length; at += 3)
        dabs.push({ x: points[at]!, y: points[at + 1]!, press: points[at + 2]! })
    return dabs
}

const middle = (a: Dab, b: Dab): Dab => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    press: (a.press + b.press) / 2,
})

/** A pencil or an eraser is a line to stroke; a brush, whose width varies, an area to fill. */
export const isFilled = (stroke: Stroke): boolean => stroke.tool === 'brush'

/** Writes the path of a stroke, in the units of its drawing. */
export function traceStroke(stroke: Stroke, pen: PathPen): void {
    const dabs = dabsOf(stroke)
    const first = dabs[0]
    if (first === undefined) return
    if (isFilled(stroke)) return traceBrush(dabs, stroke.size, pen)
    pen.moveTo(first.x, first.y)
    // A point alone is a line of no length, which round ends make a dot.
    if (dabs.length === 1) return pen.lineTo(first.x + 0.01, first.y)
    for (let index = 1; index < dabs.length - 1; index += 1) {
        const dab = dabs[index]!
        const next = middle(dab, dabs[index + 1]!)
        pen.quadraticCurveTo(dab.x, dab.y, next.x, next.y)
    }
    const last = dabs.at(-1)!
    pen.lineTo(last.x, last.y)
}

/** The curve through the dabs, as points close enough to look like one. */
function flatten(dabs: readonly Dab[], step: number): Dab[] {
    if (dabs.length < 3) return [...dabs]
    const flat = [dabs[0]!]
    let from = dabs[0]!
    for (let index = 1; index < dabs.length - 1; index += 1) {
        const by = dabs[index]!
        const to = middle(by, dabs[index + 1]!)
        const length =
            Math.hypot(by.x - from.x, by.y - from.y) + Math.hypot(to.x - by.x, to.y - by.y)
        const count = Math.min(24, Math.max(1, Math.ceil(length / step)))
        for (let part = 1; part <= count; part += 1) {
            const t = part / count
            const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2]
            flat.push({
                x: from.x * a + by.x * b + to.x * c,
                y: from.y * a + by.y * b + to.y * c,
                press: from.press * a + by.press * b + to.press * c,
            })
        }
        from = to
    }
    flat.push(dabs.at(-1)!)
    return flat
}

/** Points around `dab`, from the angle `from` through `sweep`, both ends left out. */
function around(dab: Dab, r: number, from: number, sweep: number): Point[] {
    const count = Math.floor(Math.abs(sweep) / Math.max(0.12, Math.min(0.6, 1.2 / Math.sqrt(r))))
    return Array.from({ length: count }, (_, index) => {
        const angle = from + (sweep * (index + 1)) / (count + 1)
        return { x: dab.x + Math.cos(angle) * r, y: dab.y + Math.sin(angle) * r }
    })
}

/**
 * One outline, down one side of the line and back up the other. Where the line bends more than
 * its width allows, the inner side passes by the middle: the outline then turns the same way
 * everywhere, and no hole opens in it.
 */
function traceBrush(dabs: readonly Dab[], size: number, pen: PathPen): void {
    const flat = flatten(dabs, Math.max(1, size / 5)).filter(
        (dab, index, all) =>
            index === 0 || Math.hypot(dab.x - all[index - 1]!.x, dab.y - all[index - 1]!.y) > 0.01
    )
    const radius = ({ press }: Dab) => Math.max(0.2, (press * size) / 2)
    const at = (dab: Dab, angle: number): Point => ({
        x: dab.x + Math.cos(angle) * radius(dab),
        y: dab.y + Math.sin(angle) * radius(dab),
    })
    const first = flat[0]!
    const side = (line: readonly Dab[]): Point[] =>
        line.slice(1).flatMap((dab, index) => {
            const before = line[index]!
            const after = line[index + 2]
            const normal = Math.atan2(dab.y - before.y, dab.x - before.x) + Math.PI / 2
            const points = [at(before, normal), at(dab, normal)]
            // Past the end, half a turn to the other side.
            if (after === undefined)
                return [...points, ...around(dab, radius(dab), normal, -Math.PI)]
            const turn = Math.atan2(after.y - dab.y, after.x - dab.x) + Math.PI / 2 - normal
            const bend = Math.atan2(Math.sin(turn), Math.cos(turn))
            if (bend < 0) return [...points, ...around(dab, radius(dab), normal, bend)]
            const room = Math.min(
                Math.hypot(dab.x - before.x, dab.y - before.y),
                Math.hypot(after.x - dab.x, after.y - dab.y)
            )
            return bend * radius(dab) > room ? [...points, dab] : points
        })
    const outline =
        flat.length === 1
            ? [at(first, 0), ...around(first, radius(first), 0, -Math.PI * 2)]
            : [...side(flat), ...side([...flat].reverse())]
    outline.forEach(({ x, y }, index) => (index === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y)))
    pen.closePath()
}

/** Whether its strokes have to be drawn together, apart from the page, before they are laid. */
export function drawnApart(layer: DrawingLayer): boolean {
    return (
        layer.strokes.some(stroke => stroke.tool === 'eraser') ||
        (layer.opacity < 1 && layer.strokes.length > 1)
    )
}

// ---------------------------------------------------------------------------
// Drawing with a hand

const tenth = (value: number) => Math.round(value * 10) / 10

/** Points that say nothing the others do not: what a line between their neighbors passes by. */
function thinned(dabs: readonly Dab[], tolerance: number): Dab[] {
    const kept = new Set([0, dabs.length - 1])
    const spans: [number, number][] = [[0, dabs.length - 1]]
    for (let span = spans.pop(); span !== undefined; span = spans.pop()) {
        const [start, end] = span
        const a = dabs[start]!
        const b = dabs[end]!
        let furthest = tolerance
        let at = -1
        for (let index = start + 1; index < end; index += 1) {
            const away = distanceToSegment(dabs[index]!, a, b)
            if (away <= furthest) continue
            furthest = away
            at = index
        }
        if (at < 0) continue
        kept.add(at)
        spans.push([start, at], [at, end])
    }
    return dabs.filter((_, index) => kept.has(index))
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = dx * dx + dy * dy
    const t =
        length === 0
            ? 0
            : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length))
    return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t)
}

export interface HandStroke {
    /** `press` is what a pen reports, from 0 to 1, or null for a finger or a mouse. */
    readonly add: (point: Point, press: number | null) => void
    /** The stroke so far, in page pixels. */
    readonly read: () => Stroke
}

/** The ends of a brush stroke come to a point, unless it is only a dab. */
function tapered(dabs: readonly Dab[], size: number): Dab[] {
    const along = [0]
    dabs.slice(1).forEach(({ x, y }, index) => {
        const { x: fromX, y: fromY } = dabs[index]!
        along.push(along[index]! + Math.hypot(x - fromX, y - fromY))
    })
    const length = along.at(-1)!
    const reach = Math.min(size * 1.6, length / 3)
    if (length < size) return [...dabs]
    return dabs.map((dab, index) => {
        const end = Math.min(along[index]!, length - along[index]!) / reach
        return end >= 1 ? dab : { ...dab, press: dab.press * (0.25 + 0.75 * end) }
    })
}

/** Follows a hand on the page. `pixel` is the size of a screen pixel there. */
export function followHand(look: Omit<Stroke, 'points'>, pixel: number): HandStroke {
    const brush = look.tool === 'brush'
    const dabs: Dab[] = []
    let press = 0.75
    let pointed = false
    let hand: Point | null = null
    return {
        add: (point, reported) => {
            const last = dabs.at(-1)
            const away = hand ? Math.hypot(point.x - hand.x, point.y - hand.y) : 0
            if (last && away < pixel * 1.5) return
            hand = point
            // A fast hand leaves a thinner line, as with ink.
            const wanted = reported ?? Math.max(0.35, 1 - away / pixel / 45)
            pointed ||= reported === null
            press += (wanted - press) * 0.35
            // The line lags a little behind the hand, which takes its shaking away.
            const at = last
                ? { x: last.x + (point.x - last.x) * 0.55, y: last.y + (point.y - last.y) * 0.55 }
                : point
            dabs.push({ ...at, press: brush ? press : 1 })
        },
        read: () => {
            const last = dabs.at(-1)
            const whole =
                hand && last && (hand.x !== last.x || hand.y !== last.y)
                    ? [...dabs, { ...last, ...hand }]
                    : dabs
            let tolerance = pixel * 0.35
            let kept = thinned(whole, tolerance)
            while (kept.length > MAX_STROKE_POINTS) {
                tolerance *= 2
                kept = thinned(kept, tolerance)
            }
            return {
                ...look,
                points: (brush && pointed ? tapered(kept, look.size) : kept).flatMap(
                    ({ x, y, press: share }) => [tenth(x), tenth(y), Math.round(share * 100) / 100]
                ),
            }
        },
    }
}

function reachOf(stroke: Stroke): Bounds {
    const dabs = dabsOf(stroke)
    const xs = dabs.map(({ x }) => x)
    const ys = dabs.map(({ y }) => y)
    const around = stroke.size / 2 + 1
    const x = Math.floor(Math.min(...xs) - around)
    const y = Math.floor(Math.min(...ys) - around)
    return {
        x,
        y,
        width: Math.ceil(Math.max(...xs) + around) - x,
        height: Math.ceil(Math.max(...ys) + around) - y,
    }
}

/** How many units of the drawing a page pixel is, on each side. */
const unitsOf = ({ view, width, height }: DrawingLayer) => ({
    x: view.width / Math.max(width, 0.01),
    y: view.height / Math.max(height, 0.01),
})

function toDrawing(layer: DrawingLayer, point: Point): Point {
    const at = toLocal(layer, point)
    const units = unitsOf(layer)
    return { x: layer.view.x + at.x * units.x, y: layer.view.y + at.y * units.y }
}

/** A new drawing with this stroke alone. */
export function drawingOf(stroke: Stroke): DrawingLayer {
    const view = reachOf(stroke)
    return createDrawing([stroke], view)
}

/**
 * The drawing with one more stroke, given in page pixels, wherever the drawing was moved, sized
 * and turned since. Its box grows to hold it; an eraser never needs more room.
 */
export function withStroke(layer: DrawingLayer, stroke: Stroke): DrawingLayer {
    const units = unitsOf(layer)
    const own: Stroke = {
        ...stroke,
        size: Math.max(0.1, tenth(stroke.size * Math.sqrt(units.x * units.y))),
        points: dabsOf(stroke).flatMap(dab => {
            const { x, y } = toDrawing(layer, dab)
            return [tenth(x), tenth(y), dab.press]
        }),
    }
    const strokes = [...layer.strokes, own]
    if (stroke.tool === 'eraser') return { ...layer, strokes }
    const { view } = layer
    const reach = reachOf(own)
    const x = Math.min(view.x, reach.x)
    const y = Math.min(view.y, reach.y)
    const grown = {
        x,
        y,
        width: Math.max(view.x + view.width, reach.x + reach.width) - x,
        height: Math.max(view.y + view.height, reach.y + reach.height) - y,
    }
    const corner = fromLocal(layer, { x: (x - view.x) / units.x, y: (y - view.y) / units.y })
    return {
        ...layer,
        ...corner,
        width: grown.width / units.x,
        height: grown.height / units.y,
        view: grown,
        strokes,
    }
}

/** Whether a point of the page is on one of its strokes, give or take `slack` page pixels. */
export function onDrawing(layer: DrawingLayer, point: Point, slack: number): boolean {
    const units = unitsOf(layer)
    const at = toDrawing(layer, point)
    const near = slack * Math.max(units.x, units.y)
    return layer.strokes.some(stroke => {
        if (stroke.tool === 'eraser') return false
        const dabs = dabsOf(stroke)
        const reach = stroke.size / 2 + near
        return dabs.some(
            (dab, index) => distanceToSegment(at, dab, dabs[index + 1] ?? dab) <= reach
        )
    })
}

/** The drawings an eraser stroke passes over: what is locked or hidden is out of reach. */
export function erasedBy(layers: readonly Layer[], stroke: Stroke): string[] {
    // All along the line: a straight one is kept as its two ends.
    const dabs = dabsOf(stroke).flatMap((dab, index, all) => {
        const next = all[index + 1]
        if (next === undefined) return [dab]
        const steps = Math.ceil(
            Math.hypot(next.x - dab.x, next.y - dab.y) / Math.max(1, stroke.size / 2)
        )
        return Array.from({ length: steps }, (_, step) => ({
            x: dab.x + ((next.x - dab.x) * step) / steps,
            y: dab.y + ((next.y - dab.y) * step) / steps,
        }))
    })
    return layers.flatMap(layer =>
        layer.kind === 'drawing' &&
        !layer.hidden &&
        !layer.locked &&
        dabs.some(dab => onDrawing(layer, dab, stroke.size / 2))
            ? [layer.id]
            : []
    )
}

/** The same drawing in another color. */
export function recolored(layer: DrawingLayer, color: string): Pick<DrawingLayer, 'strokes'> {
    return {
        strokes: layer.strokes.map(stroke =>
            stroke.tool === 'eraser' ? stroke : { ...stroke, color }
        ),
    }
}

/** The color it is mostly seen in: that of its last stroke. */
export function drawingColor(layer: DrawingLayer): string {
    return layer.strokes.filter(({ tool }) => tool !== 'eraser').at(-1)?.color ?? '#000000'
}

const TOOLS = ['pencil', 'brush', 'eraser'] as const

export const isStrokeTool = (tool: string): tool is StrokeTool =>
    (TOOLS as readonly string[]).includes(tool)

/** Seen on nearly any picture, until another color is chosen. */
export const STROKE_COLOR = '#e5383b'

/** A width that suits a page of this size before anyone chooses one. */
export function strokeSize(tool: StrokeTool, page: Size): number {
    const share = { pencil: 150, brush: 45, eraser: 20 }[tool]
    return Math.max(2, Math.round(Math.max(page.width, page.height) / share))
}

/**
 * The document with a stroke on it. It joins the drawing `into`, or begins one called `fresh`
 * above everything; an eraser goes to every drawing it passes over.
 */
export function drawOn(
    document: ImageDocument,
    stroke: Stroke,
    into: string | null,
    fresh: string
): { readonly document: ImageDocument; readonly id: string | null } {
    const { layers } = document
    if (stroke.tool === 'eraser') {
        const reached = erasedBy(layers, stroke)
        return {
            id: into,
            document: {
                ...document,
                layers: layers.map(layer =>
                    layer.kind === 'drawing' &&
                    reached.includes(layer.id) &&
                    layer.strokes.length < MAX_STROKES
                        ? withStroke(layer, stroke)
                        : layer
                ),
            },
        }
    }
    const joined = layers.find(layer => layer.id === into)
    if (
        joined?.kind === 'drawing' &&
        !joined.hidden &&
        !joined.locked &&
        joined.strokes.length < MAX_STROKES
    )
        return {
            id: joined.id,
            document: {
                ...document,
                layers: layers.map(layer =>
                    layer === joined ? withStroke(joined, stroke) : layer
                ),
            },
        }
    if (layers.length >= MAX_LAYERS) return { document, id: null }
    return {
        id: fresh,
        document: { ...document, layers: [...layers, { ...drawingOf(stroke), id: fresh }] },
    }
}
