import type { Point } from './geometry'
import type { PathPoint } from './image-document'
import { cornerPoint } from './path'

/** One stretch of a path, from where the pen was put down to where it was lifted. */
export interface Contour {
    readonly points: readonly PathPoint[]
    readonly closed: boolean
}

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/giu
const COUNTS: Readonly<Record<string, number>> = {
    M: 2,
    L: 2,
    H: 1,
    V: 1,
    C: 6,
    S: 4,
    Q: 4,
    T: 2,
    A: 7,
    Z: 0,
}

/** The numbers of a path, with the two flags of an arc that may be written without a space. */
function commands(data: string): { name: string; values: number[] }[] | null {
    const list: { name: string; values: number[] }[] = []
    let at = 0
    const skip = () => {
        while (at < data.length && /[\s,]/u.test(data[at]!)) at += 1
    }
    for (;;) {
        skip()
        if (at >= data.length) return list
        const name = data[at]!
        const count = COUNTS[name.toUpperCase()]
        if (count === undefined) return null
        at += 1
        const values: number[] = []
        for (;;) {
            skip()
            if (at >= data.length || /[a-df-z]/iu.test(data[at]!)) break
            const place = values.length % 7
            if (count === 7 && (place === 3 || place === 4)) {
                if (data[at] !== '0' && data[at] !== '1') return null
                values.push(Number(data[at]))
                at += 1
                continue
            }
            NUMBER.lastIndex = at
            const read = NUMBER.exec(data)
            if (read === null || read.index !== at) return null
            values.push(Number(read[0]))
            at = NUMBER.lastIndex
        }
        if (count === 0 ? values.length > 0 : values.length === 0 || values.length % count !== 0)
            return null
        list.push({ name, values })
    }
}

/** An arc of an ellipse as curves: each has its two handles and its end. */
function arc(from: Point, values: readonly number[], to: Point): [Point, Point, Point][] {
    let [rx, ry] = [Math.abs(values[0]!), Math.abs(values[1]!)]
    const turn = (values[2]! * Math.PI) / 180
    if (from.x === to.x && from.y === to.y) return []
    if (rx === 0 || ry === 0) return [[from, to, to]]
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    const [halfX, halfY] = [(from.x - to.x) / 2, (from.y - to.y) / 2]
    const x = cos * halfX + sin * halfY
    const y = -sin * halfX + cos * halfY
    // Too small to reach from one end to the other, it grows until it does.
    const short = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2)
    if (short > 1) [rx, ry] = [rx * short, ry * short]
    const under = (rx * ry) ** 2 / ((rx * y) ** 2 + (ry * x) ** 2) - 1
    const side = (values[3] === values[4] ? -1 : 1) * Math.sqrt(Math.max(0, under))
    const [cx, cy] = [(side * rx * y) / ry, (-side * ry * x) / rx]
    const start = Math.atan2((y - cy) / ry, (x - cx) / rx)
    let sweep = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start
    if (values[4] === 1 && sweep < 0) sweep += 2 * Math.PI
    if (values[4] === 0 && sweep > 0) sweep -= 2 * Math.PI
    const place = (px: number, py: number): Point => ({
        x: cos * rx * px - sin * ry * py + cos * cx - sin * cy + (from.x + to.x) / 2,
        y: sin * rx * px + cos * ry * py + sin * cx + cos * cy + (from.y + to.y) / 2,
    })
    const count = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-6))
    const reach = (4 / 3) * Math.tan(sweep / count / 4)
    return Array.from({ length: count }, (_, index) => {
        const [a, b] = [start + (sweep * index) / count, start + (sweep * (index + 1)) / count]
        const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)]
        return [
            place(ca - reach * sa, sa + reach * ca),
            place(cb + reach * sb, sb - reach * cb),
            index === count - 1 ? to : place(cb, sb),
        ]
    })
}

const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6

/** A path that comes back to its start has one point there, not two. */
function joined(points: PathPoint[], closed: boolean): Contour {
    const [first, last] = [points[0]!, points.at(-1)!]
    if (!closed || points.length < 3 || !near(first, last)) return { points, closed }
    return { points: [{ ...first, in: last.in }, ...points.slice(1, -1)], closed }
}

/** The last handle of a curve, which S and T continue. */
interface Pull {
    readonly kind: 'C' | 'Q'
    readonly at: Point
}

/** The points of a path as an SVG writes it, or null when it is not written well. */
export function readContours(data: string): Contour[] | null {
    const list = commands(data)
    if (list === null || (list.length > 0 && list[0]!.name.toUpperCase() !== 'M')) return null
    const contours: Contour[] = []
    let points: PathPoint[] = []
    let now: Point = { x: 0, y: 0 }
    let start = now
    let handle = null as Pull | null
    const end = (closed: boolean) => {
        if (points.length > 1) contours.push(joined(points, closed))
        points = []
    }
    const curve = (a: Point, b: Point, to: Point) => {
        if (points.length === 0) points.push(cornerPoint(now))
        const last = points.at(-1)!
        const [out, into] = [
            { x: a.x - now.x, y: a.y - now.y },
            { x: b.x - to.x, y: b.y - to.y },
        ]
        points[points.length - 1] = { ...last, out: near(a, now) ? null : out }
        points.push({ ...to, in: near(b, to) ? null : into, out: null })
        now = to
    }
    const line = (to: Point) => {
        if (points.length === 0) points.push(cornerPoint(now))
        points.push(cornerPoint(to))
        now = to
    }
    const toward = (a: Point, b: Point, share: number): Point => ({
        x: a.x + (b.x - a.x) * share,
        y: a.y + (b.y - a.y) * share,
    })
    for (const { name, values } of list) {
        const kind = name.toUpperCase()
        const own = kind === name ? { x: 0, y: 0 } : null
        if (kind === 'Z') {
            end(true)
            now = start
            handle = null
            continue
        }
        const step = COUNTS[kind]!
        for (let index = 0; index < values.length; index += step) {
            const part = values.slice(index, index + step)
            const from = own ?? now
            const at = (place: number): Point => ({
                x: from.x + part[place]!,
                y: from.y + part[place + 1]!,
            })
            const mirrored = (of: 'C' | 'Q'): Point =>
                handle?.kind === of
                    ? { x: 2 * now.x - handle.at.x, y: 2 * now.y - handle.at.y }
                    : now
            let next: Pull | null = null
            if (kind === 'M' && index === 0) {
                end(false)
                now = at(0)
                start = now
            } else if (kind === 'M' || kind === 'L') line(at(0))
            else if (kind === 'H') line({ x: from.x + part[0]!, y: now.y })
            else if (kind === 'V') line({ x: now.x, y: from.y + part[0]! })
            else if (kind === 'C' || kind === 'S') {
                const first = kind === 'C' ? at(0) : mirrored('C')
                const second = at(step - 4)
                curve(first, second, at(step - 2))
                next = { kind: 'C', at: second }
            } else if (kind === 'Q' || kind === 'T') {
                const pull = kind === 'Q' ? at(0) : mirrored('Q')
                const to = at(step - 2)
                curve(toward(now, pull, 2 / 3), toward(to, pull, 2 / 3), to)
                next = { kind: 'Q', at: pull }
            } else for (const part_ of arc(now, part, at(5))) curve(...part_)
            handle = next
        }
    }
    end(false)
    return contours
}

const short = (value: number) => String(Math.round(value * 1e4) / 1e4)

/** The same stretch, written as a path of its own. */
export function writeContour({ points, closed }: Contour): string {
    const pair = ({ x, y }: Point) => `${short(x)} ${short(y)}`
    const from = (point: Point, handle: Point | null): Point =>
        handle ? { x: point.x + handle.x, y: point.y + handle.y } : point
    const step = (a: PathPoint, b: PathPoint) =>
        a.out === null && b.in === null
            ? `L${pair(b)}`
            : `C${pair(from(a, a.out))} ${pair(from(b, b.in))} ${pair(b)}`
    const steps = points.slice(1).map((point, index) => step(points[index]!, point))
    if (closed) steps.push(step(points.at(-1)!, points[0]!), 'Z')
    return `M${pair(points[0]!)}${steps.join('')}`
}
