import { NO_GUIDES, snapBounds, type Bounds, type Guides, type Point } from './geometry'
import type { HistoryStore } from './history'
import {
    layerId,
    MAX_LAYERS,
    MAX_PATH_POINTS,
    patchLayers,
    type ImageDocument,
    type PathLayer,
    type PathPoint,
} from './image-document'
import {
    atRightAngle,
    cornerPoint,
    nearestOnPath,
    pagePath,
    pathOf,
    pulledPoint,
    reversedPath,
    withHandle,
    withPagePath,
    withPointAt,
    type HandleSide,
} from './path'
import type { Pen } from './pen'

/** What a hand holds down while it points. A finger holds nothing. */
export interface PathKeys {
    readonly shiftKey: boolean
    readonly altKey: boolean
    readonly ctrlKey: boolean
    readonly metaKey: boolean
}

/** A press of the mouse, a pen or a finger. */
export interface PathPress extends PathKeys {
    readonly pointerType: string
}

/** What goes on from a press until it is lifted, on the page. */
export interface PathGesture {
    cursor?: string
    move: (to: Point, keys: PathKeys) => void
    /** `moved` is false for a click. */
    end: (moved: boolean) => void
    cancel: () => void
}

export interface PathSurface {
    readonly history: HistoryStore<ImageDocument>
    readonly pen: Pen
    readonly selection: readonly string[]
    /** The line of a new path. Its width suits the page when nobody chose one. */
    readonly stroke: string
    readonly strokeWidth?: number
    /** Screen pixels in page pixels. */
    readonly px: (screenPixels: number) => number
    /** What points line up with: the page and every other layer. */
    readonly around: (source: ImageDocument, id: string | null) => Bounds[]
    readonly onGuides: (guides: Guides) => void
    readonly onMarquee: (box: Bounds) => void
    readonly onSelect: (ids: string[]) => void
    /** The path is closed: there is nothing left to draw. */
    readonly onDone: () => void
}

/** How wide a new line is on a page of this width, until someone chooses. */
export const penSize = (width: number) => Math.max(2, Math.round(width / 160))

/** A finger, for the screens that have no other pointer. */
export const FINGER: PathPress = {
    pointerType: 'touch',
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
}

const away = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const from = (a: Point, b: Point): Point => ({ x: b.x - a.x, y: b.y - a.y })
const still = ({ x, y }: Point): Bounds => ({ x, y, width: 0, height: 0 })

export interface ShownHandle {
    readonly index: number
    readonly side: HandleSide
    readonly at: Point
}

/** The handles of the picked points, and those that face them at the other end of their lines. */
export function shownHandles(
    points: readonly PathPoint[],
    closed: boolean,
    picked: readonly number[]
): ShownHandle[] {
    const count = points.length
    const wanted = new Set<string>()
    for (const index of picked) {
        wanted.add(`${index} in`).add(`${index} out`)
        if (closed || index > 0) wanted.add(`${(index + count - 1) % count} out`)
        if (closed || index < count - 1) wanted.add(`${(index + 1) % count} in`)
    }
    return points.flatMap((point, index) =>
        (['in', 'out'] as const).flatMap(side => {
            const handle = point[side]
            return handle && wanted.has(`${index} ${side}`)
                ? [{ index, side, at: { x: point.x + handle.x, y: point.y + handle.y } }]
                : []
        })
    )
}

export type PathTarget =
    | { readonly on: 'handle'; readonly index: number; readonly side: HandleSide }
    | { readonly on: 'point'; readonly index: number }
    | { readonly on: 'line'; readonly segment: number; readonly t: number; readonly at: Point }

/** What the pen and the points do under a pointer. Everything here is in page pixels. */
export function pathGestures({
    history,
    pen,
    selection,
    stroke,
    strokeWidth,
    px,
    around,
    onGuides,
    onMarquee,
    onSelect,
    onDone,
}: PathSurface) {
    const reachOf = (touch: boolean) => px(touch ? 20 : 8)

    /** Where a point goes: on what it lines up with, or at 45 degrees from another. */
    function settle(
        point: Point,
        keys: PathKeys,
        line: Point | null,
        others: () => readonly Bounds[]
    ): Point {
        if (keys.shiftKey && line) {
            onGuides(NO_GUIDES)
            return atRightAngle(line, point)
        }
        // Whole pixels, until the view is close enough to see between them.
        const step = px(1) >= 0.5 ? 1 : 0.1
        const whole = {
            x: Math.round(point.x / step) * step,
            y: Math.round(point.y / step) * step,
        }
        if (keys.ctrlKey || keys.metaKey) {
            onGuides(NO_GUIDES)
            return whole
        }
        const snap = snapBounds(still(point), others(), px(5))
        onGuides(snap.guides)
        return {
            x: snap.guides.vertical.length > 0 ? point.x + snap.dx : whole.x,
            y: snap.guides.horizontal.length > 0 ? point.y + snap.dy : whole.y,
        }
    }

    const show = (layer: PathLayer) =>
        history.preview(current => patchLayers(current, [layer.id], () => layer))
    const ending = { end: () => history.commit(), cancel: () => history.cancel() }

    /** Where the next point would go, and whether it would close the path. */
    function aim(point: Point, keys: PathKeys, touch = false) {
        const points = pen.draft ? pagePath(pen.draft) : []
        const [first, last] = [points[0], points.at(-1)]
        if (points.length > 1 && away(first!, point) <= reachOf(touch)) {
            onGuides(NO_GUIDES)
            return { at: { x: first!.x, y: first!.y }, closes: true, points }
        }
        const at = settle(point, keys, last ?? null, () => [
            ...around(history.read(), pen.draft?.id ?? null),
            ...points.map(still),
        ])
        return { at, closes: false, points }
    }

    /** An open path that is picked goes on from the end that is pressed. */
    function resumed(point: Point, touch: boolean): PathLayer | null {
        const layer = history.read().layers.find(({ id }) => selection.includes(id))
        if (selection.length !== 1 || layer?.kind !== 'path') return null
        if (layer.closed || layer.locked || layer.hidden) return null
        const points = pagePath(layer)
        if (away(points.at(-1)!, point) <= reachOf(touch)) return layer
        return away(points[0]!, point) <= reachOf(touch)
            ? withPagePath(layer, reversedPath(points))
            : null
    }

    /** The last point is pressed again: its line leaves straight, or as it is pulled. */
    function leaveAgain(layer: PathLayer): PathGesture {
        const points = pagePath(layer)
        const last = points.at(-1)!
        const pull = (out: Point | null) =>
            show(withPagePath(layer, [...points.slice(0, -1), { ...last, out }]))
        history.begin()
        return {
            cursor: 'crosshair',
            move: (to, event) => pull(from(last, event.shiftKey ? atRightAngle(last, to) : to)),
            end: moved => {
                if (!moved && last.out !== null) pull(null)
                history.commit()
            },
            cancel: ending.cancel,
        }
    }

    function draw(point: Point, event: PathPress): PathGesture | null {
        const touch = event.pointerType === 'touch'
        const before = history.read()
        const layer = pen.draft
        if (layer === null) {
            const open = resumed(point, touch)
            if (open !== null) {
                pen.begin(open.id, before)
                const again = leaveAgain(open)
                // It may have been turned around, to go on from its first point.
                show(open)
                return again
            }
            if (before.layers.length >= MAX_LAYERS) return null
        }
        const { at, closes, points } = aim(point, event, touch)
        if (layer !== null && closes) return close(layer, points, point)
        if (layer !== null && away(points.at(-1)!, point) <= reachOf(touch))
            return leaveAgain(layer)
        if (points.length >= MAX_PATH_POINTS) return null
        const id = layer?.id ?? layerId()
        let added: PathPoint = cornerPoint(at)
        const place = () => {
            if (layer !== null) return show(withPagePath(layer, [...points, added]))
            const { width } = before.page
            const made = pathOf([added], false, {
                id,
                stroke,
                strokeWidth: strokeWidth ?? penSize(width),
            })
            history.preview(() => ({ ...before, layers: [...before.layers, made] }))
        }
        history.begin()
        place()
        if (layer === null) {
            pen.begin(id, before)
            onSelect([id])
        }
        return {
            cursor: 'crosshair',
            move: (to, { shiftKey, altKey }) => {
                // Seen from where it was pressed: the point may have moved to line up.
                const pull = from(point, shiftKey ? atRightAngle(point, to) : to)
                // Alt leaves the line that arrives as it is, and only turns the one that leaves.
                added = altKey ? { ...added, out: pull } : pulledPoint(at, pull)
                place()
            },
            ...ending,
        }
    }

    function close(layer: PathLayer, points: readonly PathPoint[], pressed: Point): PathGesture {
        const first = points[0]!
        const join = (start: PathPoint) =>
            show(withPagePath(layer, [start, ...points.slice(1)], true))
        history.begin()
        join(first)
        return {
            cursor: 'crosshair',
            move: (to, event) => {
                const pull = from(pressed, event.shiftKey ? atRightAngle(pressed, to) : to)
                join({ ...first, in: { x: -pull.x, y: -pull.y } })
            },
            end: () => {
                history.commit()
                onDone()
            },
            cancel: ending.cancel,
        }
    }

    /** What is under the pointer of the path being shaped. The closest wins, a point on a tie. */
    function find(point: Point, touch: boolean): PathTarget | null {
        const layer = pen.shaped
        if (layer === null) return null
        const points = pagePath(layer)
        const near: { target: PathTarget; distance: number }[] = [
            ...points.map((at, index) => ({
                target: { on: 'point', index } as const,
                distance: away(at, point) - px(1),
            })),
            ...shownHandles(points, layer.closed, pen.picked).map(({ index, side, at }) => ({
                target: { on: 'handle', index, side } as const,
                distance: away(at, point),
            })),
        ].filter(({ distance }) => distance <= reachOf(touch))
        near.sort((one, other) => one.distance - other.distance)
        if (near[0]) return near[0].target
        const hit = nearestOnPath(points, layer.closed, point)
        if (hit === null || points.length >= MAX_PATH_POINTS) return null
        const wide = Math.max(reachOf(touch), layer.stroke ? layer.strokeWidth / 2 : 0)
        return hit.distance <= wide
            ? { on: 'line', segment: hit.segment, t: hit.t, at: hit.at }
            : null
    }

    /** Moves points together. The one that was pressed lines up with what is around. */
    function carry(
        layer: PathLayer,
        points: readonly PathPoint[],
        moving: readonly number[],
        held: number
    ): PathGesture['move'] {
        const start = points[held]!
        const others = [
            ...around(history.read(), layer.id),
            ...points.filter((_, index) => !moving.includes(index)).map(still),
        ]
        return (to, event) => {
            const by = from(
                start,
                settle(to, event, start, () => others)
            )
            show(
                withPagePath(
                    layer,
                    points.map((point, index) =>
                        moving.includes(index)
                            ? { ...point, x: point.x + by.x, y: point.y + by.y }
                            : point
                    )
                )
            )
        }
    }

    function shape(point: Point, event: PathPress): PathGesture | null {
        const layer = pen.shaped
        if (layer === null) return null
        const points = pagePath(layer)
        const target = find(point, event.pointerType === 'touch')
        const swap = (index: number, next: PathPoint) =>
            show(
                withPagePath(
                    layer,
                    points.map((item, at) => (at === index ? next : item))
                )
            )
        if (target === null) return pickArea(points, point, event.shiftKey)
        history.begin()
        if (target.on === 'handle') {
            const own = points[target.index]!
            return {
                cursor: 'default',
                move: (to, { shiftKey, altKey }) => {
                    const end = shiftKey ? atRightAngle(own, to) : to
                    swap(target.index, withHandle(own, target.side, from(own, end), altKey))
                },
                ...ending,
            }
        }
        if (target.on === 'line') {
            const more = withPointAt(points, target)
            const index = target.segment + 1
            const longer = withPagePath(layer, more)
            show(longer)
            pen.pick([index])
            return { cursor: 'default', move: carry(longer, more, [index], index), ...ending }
        }
        const { index } = target
        const own = points[index]!
        const had = pen.picked.includes(index)
        if (event.altKey) {
            pen.pick([index])
            return {
                cursor: 'default',
                move: to => swap(index, pulledPoint(own, from(own, to))),
                ...ending,
            }
        }
        const kept = event.shiftKey || had ? pen.picked : []
        const moving = had ? [...kept] : [...kept, index]
        if (!had) pen.pick(moving)
        return {
            cursor: 'default',
            move: carry(layer, points, moving, index),
            end: moved => {
                if (!moved && had)
                    pen.pick(event.shiftKey ? kept.filter(item => item !== index) : [index])
                history.commit()
            },
            cancel: ending.cancel,
        }
    }

    /** Picks the points in an area. A press beside the path lets go of them, then of the path. */
    function pickArea(points: readonly PathPoint[], start: Point, extend: boolean): PathGesture {
        const kept = extend ? pen.picked : []
        return {
            move: to => {
                const box = {
                    x: Math.min(start.x, to.x),
                    y: Math.min(start.y, to.y),
                    width: Math.abs(to.x - start.x),
                    height: Math.abs(to.y - start.y),
                }
                onMarquee(box)
                const inside = points.flatMap(({ x, y }, index) =>
                    x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height
                        ? [index]
                        : []
                )
                pen.pick([...new Set([...kept, ...inside])])
            },
            end: moved => {
                if (moved || extend) return
                if (pen.picked.length > 0) pen.pick([])
                else pen.leave()
            },
            cancel: () => pen.pick([...pen.picked]),
        }
    }

    /** Picks more points: the one that is pressed, or those in an area. Nothing is added. */
    function gather(point: Point, event: PathPress): PathGesture | null {
        if (pen.shaped === null) return null
        const on = find(point, event.pointerType === 'touch')?.on
        return on === 'point' || on === 'handle'
            ? shape(point, { ...event, shiftKey: true })
            : pickArea(pagePath(pen.shaped), point, true)
    }

    return { aim, draw, find, gather, shape }
}
