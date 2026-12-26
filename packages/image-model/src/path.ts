import { fromLocal, toLocal, type Bounds, type PlacedBox, type Point } from './geometry'
import {
    arrowHead,
    createPath,
    MAX_PATH_POINTS,
    type PathLayer,
    type PathPoint,
    type ShapeLayer,
} from './image-document'

/**
 * Paths drawn with the pen. The layer keeps its points in units of its own, so that moving,
 * sizing and turning it only changes its box. Whoever edits the points works on the page:
 * `pagePath` gives them there, and `withPagePath` puts them back.
 */

/** What a path is written with. A canvas has these, and Skia has the same under other names. */
export interface CurvePen {
    moveTo: (x: number, y: number) => void
    lineTo: (x: number, y: number) => void
    bezierCurveTo: (ax: number, ay: number, bx: number, by: number, x: number, y: number) => void
    closePath: () => void
}

export type HandleSide = 'in' | 'out'

type Points = readonly PathPoint[]

const add = (a: Point, b: Point | null): Point => (b ? { x: a.x + b.x, y: a.y + b.y } : a)
const less = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const times = (a: Point, by: number): Point => ({ x: a.x * by + 0, y: a.y * by + 0 })
const sizeOf = (a: Point) => Math.hypot(a.x, a.y)
const mix = (a: Point, b: Point, t: number): Point => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
})
const some = (a: Point): Point | null => (sizeOf(a) < 0.005 ? null : a)
/** A hundredth of a pixel, and never -0. */
const fine = (value: number) => Math.round(value * 100) / 100 + 0

export const cornerPoint = ({ x, y }: Point): PathPoint => ({ x, y, in: null, out: null })

/** A sharper corner than this ends flat, on a canvas as in Skia and in an SVG. */
export const PATH_MITER = 4

/** Whether its area and its line have to be drawn together before they are laid on the page. */
export const pathApart = ({ opacity, fill, stroke }: PathLayer): boolean =>
    opacity < 1 && fill !== null && stroke !== null

// ---------------------------------------------------------------------------
// Curves

type Curve = readonly [Point, Point, Point, Point]

/** The line from a point to the next, as a curve. The last one of a closed path comes back. */
function curveAt(points: Points, index: number): Curve {
    const from = points[index]!
    const to = points[(index + 1) % points.length]!
    return [from, add(from, from.out), add(to, to.in), to]
}

const isStraight = (points: Points, index: number) =>
    points[index]!.out === null && points[(index + 1) % points.length]!.in === null

const segmentCount = (points: Points, closed: boolean) =>
    points.length < 2 ? 0 : closed ? points.length : points.length - 1

function along([a, b, c, d]: Curve, t: number): Point {
    const u = 1 - t
    const [p, q, r, s] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    return {
        x: a.x * p + b.x * q + c.x * r + d.x * s,
        y: a.y * p + b.y * q + c.y * r + d.y * s,
    }
}

export function tracePath(points: Points, closed: boolean, pen: CurvePen): void {
    const first = points[0]
    if (first === undefined) return
    pen.moveTo(first.x, first.y)
    const count = segmentCount(points, closed)
    for (let index = 0; index < count; index += 1) {
        const [, b, c, to] = curveAt(points, index)
        if (!isStraight(points, index)) pen.bezierCurveTo(b.x, b.y, c.x, c.y, to.x, to.y)
        else if (index < points.length - 1) pen.lineTo(to.x, to.y)
    }
    if (closed) pen.closePath()
}

/** Where a curve turns back along an axis: the ends of its box are there or at its own ends. */
function turns(a: number, b: number, c: number, d: number): number[] {
    const [p, q, r] = [d - a + 3 * (b - c), 2 * (a - 2 * b + c), b - a]
    if (Math.abs(p) < 1e-9) return Math.abs(q) < 1e-9 ? [] : [-r / q]
    const under = q * q - 4 * p * r
    if (under < 0) return []
    const root = Math.sqrt(under)
    return [(-q + root) / (2 * p), (-q - root) / (2 * p)]
}

/** The box around the line itself, its handles and its width left out. */
export function pathBounds(points: Points, closed: boolean): Bounds {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
    const reach = ({ x, y }: Point) => {
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x)
        bottom = Math.max(bottom, y)
    }
    points.forEach(reach)
    const count = segmentCount(points, closed)
    for (let index = 0; index < count; index += 1) {
        if (isStraight(points, index)) continue
        const curve = curveAt(points, index)
        const [a, b, c, d] = curve
        for (const t of [...turns(a.x, b.x, c.x, d.x), ...turns(a.y, b.y, c.y, d.y)])
            if (t > 0 && t < 1) reach(along(curve, t))
    }
    return { x: left, y: top, width: right - left, height: bottom - top }
}

// ---------------------------------------------------------------------------
// Between the units of a layer and the page

/** The points in page pixels from the corner of the box, before it is turned. */
export function boxPath({ points, view, width, height }: PathLayer): PathPoint[] {
    const [across, down] = [width / view.width, height / view.height]
    const handle = (at: Point | null) => at && { x: at.x * across, y: at.y * down }
    return points.map(point => ({
        x: (point.x - view.x) * across,
        y: (point.y - view.y) * down,
        in: handle(point.in),
        out: handle(point.out),
    }))
}

function mapped(points: Points, place: (point: Point) => Point): PathPoint[] {
    return points.map(point => {
        const at = place(point)
        const handle = (offset: Point | null) => offset && less(place(add(point, offset)), at)
        return { ...at, in: handle(point.in), out: handle(point.out) }
    })
}

/** The points where they show on the page. */
export const pagePath = (layer: PathLayer): PathPoint[] =>
    mapped(boxPath(layer), point => fromLocal(layer, point))

const rounded = (points: Points): PathPoint[] =>
    points.map(point => {
        const handle = (at: Point | null) => at && some({ x: fine(at.x), y: fine(at.y) })
        return {
            x: fine(point.x),
            y: fine(point.y),
            in: handle(point.in),
            out: handle(point.out),
        }
    })

/** A line that is level has no height, and a box needs some. */
function viewOf(points: Points, closed: boolean): Bounds {
    const { x, y, width, height } = pathBounds(points, closed)
    const side = (start: number, size: number) =>
        size >= 1
            ? ([fine(start), fine(size)] as const)
            : ([fine(start + size / 2 - 0.5), 1] as const)
    const [left, wide] = side(x, width)
    const [top, high] = side(y, height)
    return { x: left, y: top, width: wide, height: high }
}

/** The layer with other points, given on the page. Its box fits them again, turned as it was. */
export function withPagePath(layer: PathLayer, on: Points, closed = layer.closed): PathLayer {
    const points = rounded(
        mapped(on, point => add(toLocal(layer, point), { x: layer.x, y: layer.y }))
    )
    const view = viewOf(points, closed)
    const corner = fromLocal(layer, { x: view.x - layer.x, y: view.y - layer.y })
    return {
        ...layer,
        ...corner,
        width: view.width,
        height: view.height,
        view,
        points,
        closed,
    }
}

/** A new path through these points of the page. */
export function pathOf(
    on: Points,
    closed: boolean,
    look: Partial<Omit<PathLayer, 'points' | 'view'>> = {}
): PathLayer {
    const points = rounded(on)
    return createPath(points, viewOf(points, closed), { ...look, closed })
}

/** The box around points given in the units of the layer, which stay where they are. */
export function fitPath(layer: PathLayer): PathLayer {
    const view = viewOf(layer.points, layer.closed)
    const [across, down] = [layer.width / layer.view.width, layer.height / layer.view.height]
    const corner = fromLocal(layer, {
        x: (view.x - layer.view.x) * across,
        y: (view.y - layer.view.y) * down,
    })
    return {
        ...layer,
        ...corner,
        width: view.width * across,
        height: view.height * down,
        view,
    }
}

// ---------------------------------------------------------------------------
// Pointing at a path

export interface PathHit {
    /** The line from this point to the next. */
    readonly segment: number
    /** How far along it, from 0 to 1. */
    readonly t: number
    readonly at: Point
    readonly distance: number
}

const STEPS = 24

/** The place of the line that is closest to a point. */
export function nearestOnPath(points: Points, closed: boolean, point: Point): PathHit | null {
    let best: PathHit | null = null
    const count = segmentCount(points, closed)
    for (let segment = 0; segment < count; segment += 1) {
        const curve = curveAt(points, segment)
        const look = (t: number) => {
            const at = along(curve, t)
            const distance = sizeOf(less(at, point))
            if (best === null || distance < best.distance) best = { segment, t, at, distance }
            return distance
        }
        let near = 0
        let least = Infinity
        for (let step = 0; step <= STEPS; step += 1) {
            const distance = look(step / STEPS)
            if (distance < least) [near, least] = [step / STEPS, distance]
        }
        let reach = 1 / STEPS
        while (reach > 0.0005) {
            for (const t of [near - reach / 2, near + reach / 2]) {
                if (t < 0 || t > 1) continue
                const distance = look(t)
                if (distance < least) [near, least] = [t, distance]
            }
            reach /= 2
        }
    }
    return best
}

/** Whether the filled area holds a point, as canvases fill it: by how often the line goes round. */
function holds(points: Points, closed: boolean, point: Point): boolean {
    let turnsAround = 0
    for (let segment = 0; segment < points.length; segment += 1) {
        const curve = curveAt(points, segment)
        // An open path is filled as if a straight line closed it.
        const straight = isStraight(points, segment) || (!closed && segment === points.length - 1)
        const steps = straight ? 1 : STEPS
        let from = curve[0]
        for (let step = 1; step <= steps; step += 1) {
            const to = step === steps ? curve[3] : along(curve, step / steps)
            const side = (to.x - from.x) * (point.y - from.y) - (point.x - from.x) * (to.y - from.y)
            if (from.y <= point.y && to.y > point.y && side > 0) turnsAround += 1
            if (from.y > point.y && to.y <= point.y && side < 0) turnsAround -= 1
            from = to
        }
    }
    return turnsAround !== 0
}

/** Whether a point of the page is on the line or in the area of a path. */
export function onPath(layer: PathLayer, point: Point, slack: number): boolean {
    const points = boxPath(layer)
    const at = toLocal(layer, point)
    if (layer.fill !== null && holds(points, layer.closed, at)) return true
    const hit = nearestOnPath(points, layer.closed, at)
    const wide = layer.stroke === null ? 0 : layer.strokeWidth / 2
    return hit !== null && hit.distance <= wide + slack
}

// ---------------------------------------------------------------------------
// Changing points

const replaced = (points: Points, index: number, point: PathPoint): PathPoint[] =>
    points.map((item, at) => (at === index ? point : item))

/** Whether the line passes a point without a corner. */
export function isSmooth({ in: before, out: after }: PathPoint): boolean {
    if (before === null || after === null) return false
    const lengths = sizeOf(before) * sizeOf(after)
    const cross = before.x * after.y - before.y * after.x
    const dot = before.x * after.x + before.y * after.y
    return dot < 0 && Math.abs(cross) <= lengths * 0.02
}

/**
 * The point with one handle pulled to `to`, given from the point. The other follows as long as
 * the point is smooth: opposite, and as long when it was. `alone` breaks them apart.
 */
export function withHandle(
    point: PathPoint,
    side: HandleSide,
    to: Point,
    alone: boolean
): PathPoint {
    const other = side === 'in' ? 'out' : 'in'
    const pulled = { ...point, [side]: some(to) }
    const [own, across] = [point[side], point[other]]
    if (alone || own === null || across === null || !isSmooth(point) || pulled[side] === null)
        return pulled
    const [was, far, now] = [sizeOf(own), sizeOf(across), sizeOf(to)]
    const long = Math.abs(was - far) <= Math.max(0.02, was * 0.01) ? now : far
    return { ...pulled, [other]: times(to, -long / now) }
}

/** The point with both handles pulled at once, as when it is drawn. */
export const pulledPoint = (at: Point, out: Point): PathPoint => ({
    x: at.x,
    y: at.y,
    in: some(times(out, -1)),
    out: some(out),
})

/** Makes a corner smooth, along the line between its neighbors, or a smooth point a corner. */
export function withJoint(
    points: Points,
    closed: boolean,
    index: number,
    smooth: boolean
): PathPoint[] {
    const point = points[index]!
    if (!smooth) return replaced(points, index, cornerPoint(point))
    if (isSmooth(point)) return [...points]
    if (point.in !== null || point.out !== null) {
        const { in: before, out: after } = point
        const [back, ahead] = [before && sizeOf(before), after && sizeOf(after)]
        const way = less(
            after ? times(after, 1 / ahead!) : { x: 0, y: 0 },
            before ? times(before, 1 / back!) : { x: 0, y: 0 }
        )
        const length = sizeOf(way)
        if (length > 0.01)
            return replaced(points, index, {
                ...point,
                in: times(way, -(back ?? ahead!) / length),
                out: times(way, (ahead ?? back!) / length),
            })
    }
    const count = points.length
    const before = points[index - 1] ?? (closed ? points[count - 1]! : null)
    const after = points[index + 1] ?? (closed ? points[0]! : null)
    const [from, to] = [before ?? point, after ?? point]
    const [back, ahead] = [sizeOf(less(point, from)), sizeOf(less(to, point))]
    let way = less(to, from)
    // Between two neighbors that stand at the same place, it goes past them.
    if (sizeOf(way) < 0.01) way = { x: from.y - point.y, y: point.x - from.x }
    const length = sizeOf(way)
    if (length < 0.01) return [...points]
    return replaced(points, index, {
        ...point,
        in: some(times(way, -(back || ahead) / 3 / length)),
        out: some(times(way, (ahead || back) / 3 / length)),
    })
}

/** One more point on the line, which keeps its shape. */
export function withPointAt(
    points: Points,
    { segment, t }: Pick<PathHit, 'segment' | 't'>
): PathPoint[] {
    if (points.length >= MAX_PATH_POINTS) return [...points]
    const next = (segment + 1) % points.length
    const [a, b, c, d] = curveAt(points, segment)
    if (isStraight(points, segment)) {
        const added = cornerPoint(mix(a, d, t))
        return [...points.slice(0, segment + 1), added, ...points.slice(segment + 1)]
    }
    const [ab, bc, cd] = [mix(a, b, t), mix(b, c, t), mix(c, d, t)]
    const [abc, bcd] = [mix(ab, bc, t), mix(bc, cd, t)]
    const at = mix(abc, bcd, t)
    const changed = points.map((point, index) => ({
        ...point,
        ...(index === segment ? { out: some(less(ab, a)) } : {}),
        ...(index === next ? { in: some(less(cd, d)) } : {}),
    }))
    const added = { ...at, in: some(less(abc, at)), out: some(less(bcd, at)) }
    return [...changed.slice(0, segment + 1), added, ...changed.slice(segment + 1)]
}

/** The same line, drawn the other way. */
export const reversedPath = (points: Points): PathPoint[] =>
    points.map(({ in: before, out: after, ...at }) => ({ ...at, in: after, out: before })).reverse()

/** The closest place to `to` that is level, upright or halfway between, seen from a point. */
export function atRightAngle(from: Point, to: Point): Point {
    const way = less(to, from)
    const angle = (Math.round(Math.atan2(way.y, way.x) / (Math.PI / 4)) * Math.PI) / 4
    const unit = { x: Math.cos(angle), y: Math.sin(angle) }
    return add(from, times(unit, way.x * unit.x + way.y * unit.y))
}

// ---------------------------------------------------------------------------
// Shapes

/** How long the handles of a quarter of a circle are, for a radius of one. */
const QUARTER = 0.5522847498

/** A box of this size whose corners are quarters of an ellipse. Half its sides make an ellipse. */
export function roundedOutline(w: number, h: number, across: number, down: number): PathPoint[] {
    const [dx, dy] = [across * QUARTER, down * QUARTER]
    const ends: PathPoint[] = [
        { x: across, y: 0, in: { x: -dx, y: 0 }, out: null },
        { x: w - across, y: 0, in: null, out: { x: dx, y: 0 } },
        { x: w, y: down, in: { x: 0, y: -dy }, out: null },
        { x: w, y: h - down, in: null, out: { x: 0, y: dy } },
        { x: w - across, y: h, in: { x: dx, y: 0 }, out: null },
        { x: across, y: h, in: null, out: { x: -dx, y: 0 } },
        { x: 0, y: h - down, in: { x: 0, y: dy }, out: null },
        { x: 0, y: down, in: null, out: { x: 0, y: -dy } },
    ]
    // Where a side has no length left, its two ends are one point.
    const joined: PathPoint[] = []
    for (let index = 0; index < ends.length; index += 2) {
        const [arrives, leaves] = [ends[index]!, ends[index + 1]!]
        if (sizeOf(less(arrives, leaves)) < 0.01) joined.push({ ...arrives, out: leaves.out })
        else joined.push(arrives, leaves)
    }
    return joined
}

function outlineOf(layer: ShapeLayer): PathPoint[] {
    const { width: w, height: h, shape } = layer
    const middle = h / 2
    if (shape === 'line')
        return [cornerPoint({ x: 0, y: middle }), cornerPoint({ x: w, y: middle })]
    if (shape === 'arrow') {
        const head = arrowHead(layer)
        const half = layer.strokeWidth / 2
        return [
            { x: 0, y: middle - half },
            { x: w - head, y: middle - half },
            { x: w - head, y: middle - head / 2 },
            { x: w, y: middle },
            { x: w - head, y: middle + head / 2 },
            { x: w - head, y: middle + half },
            { x: 0, y: middle + half },
        ].map(cornerPoint)
    }
    const round = shape === 'ellipse'
    const across = round ? w / 2 : Math.min(layer.radius, w / 2, h / 2)
    const down = round ? middle : across
    if (across <= 0 || down <= 0)
        return [
            { x: 0, y: 0 },
            { x: w, y: 0 },
            { x: w, y: h },
            { x: 0, y: h },
        ].map(cornerPoint)
    return roundedOutline(w, h, across, down)
}

/** A shape as a path that looks the same, whose points can then be moved. */
export function pathFromShape(layer: ShapeLayer): PathLayer {
    const { shape, radius: _, kind: __, ...kept } = layer
    const box: PlacedBox = layer
    const on = mapped(outlineOf(layer), point => fromLocal(box, point))
    // An arrow is an area: its shaft and its head are one.
    const look = shape === 'arrow' ? { fill: layer.stroke, stroke: null } : {}
    const start = createPath(
        [],
        { x: 0, y: 0, width: 1, height: 1 },
        {
            ...kept,
            ...look,
            cap: 'round',
            join: 'miter',
        }
    )
    return withPagePath(start, on, shape !== 'line')
}
