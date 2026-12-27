// cspell:ignore XYWH
import {
    boxCorners,
    fromLocal,
    isSmooth,
    pagePath,
    pictureCorners,
    shownHandles,
    type Bounds,
    type CropState,
    type Guides,
    type PathLayer,
    type PathPoint,
    type PlacedBox,
    type Point,
    type ResizeHandle,
    type Size,
} from '@postdot/image-model'
import { Skia, StrokeCap, type SkCanvas } from '@shopify/react-native-skia'

import { curveOf, fillPaint, strokePaint } from './paint'
import { toScreen, type View } from './view'

/** How far under a box the finger finds the handle that turns it. */
export const TURN_DISTANCE = 34

const GUIDE = '#ff3b7f'

/** The outline stands a little outside, so that it never covers what it holds. */
const AROUND = 8
/** Under this length, a side has no room for a handle in its middle. */
const ROOM = 72

function around(box: PlacedBox, view: View): PlacedBox {
    const by = AROUND / view.scale
    const { x, y } = fromLocal(box, { x: -by, y: -by })
    return { ...box, x, y, width: box.width + by * 2, height: box.height + by * 2 }
}

function polygon(points: readonly Point[], closed = true) {
    const path = Skia.PathBuilder.Make()
    points.forEach((point, index) =>
        index === 0 ? path.moveTo(point.x, point.y) : path.lineTo(point.x, point.y)
    )
    return (closed ? path.close() : path).build()
}

/** The point under the middle of a box from which it is turned, on the screen. */
export function turnHandle(box: PlacedBox, view: View): Point {
    return toScreen(
        view,
        fromLocal(box, {
            x: box.width / 2,
            y: box.height + (AROUND + TURN_DISTANCE) / view.scale,
        })
    )
}

function dot(canvas: SkCanvas, { x, y }: Point, radius: number, accent: string): void {
    canvas.drawCircle(x, y, radius, fillPaint('#ffffff'))
    canvas.drawCircle(x, y, radius, strokePaint(accent, 2))
}

/** The outline and the handles of what is selected, at one size whatever the zoom. */
export function paintSelection(
    canvas: SkCanvas,
    held: PlacedBox,
    view: View,
    accent: string,
    {
        handles,
        edges,
        ends,
    }: {
        readonly handles: boolean
        readonly edges: readonly ResizeHandle[]
        /** A line is held by its two ends instead of by a box. */
        readonly ends: readonly Point[] | null
    }
): void {
    if (ends !== null) {
        for (const end of ends) dot(canvas, toScreen(view, end), 7, accent)
        return
    }
    const box = around(held, view)
    const corners = boxCorners(box).map(corner => toScreen(view, corner))
    canvas.drawPath(polygon(corners), strokePaint(accent, 1.5))
    if (!handles) return
    const at: Partial<Record<ResizeHandle, Point>> = {
        left: { x: 0, y: box.height / 2 },
        right: { x: box.width, y: box.height / 2 },
        top: { x: box.width / 2, y: 0 },
        bottom: { x: box.width / 2, y: box.height },
    }
    const handle = turnHandle(held, view)
    const foot = toScreen(view, fromLocal(box, { x: box.width / 2, y: box.height }))
    canvas.drawLine(foot.x, foot.y, handle.x, handle.y, strokePaint(accent, 1.5))
    dot(canvas, handle, 9, accent)
    for (const edge of edges) {
        const side = edge === 'left' || edge === 'right' ? box.height : box.width
        if (side * view.scale < ROOM) continue
        dot(canvas, toScreen(view, fromLocal(box, at[edge]!)), 5, accent)
    }
    for (const corner of corners) dot(canvas, corner, 7, accent)
}

/**
 * The points of a path and the handles of the picked ones, at one size whatever the zoom. A
 * corner is a square, a smooth point is round.
 */
export function paintPoints(
    canvas: SkCanvas,
    layer: PathLayer,
    picked: readonly number[],
    view: View,
    accent: string
): void {
    const points = pagePath(layer)
    const far = (at: Point | null) => at && { x: at.x * view.scale, y: at.y * view.scale }
    const shown = points.map((point): PathPoint => ({
        ...toScreen(view, point),
        in: far(point.in),
        out: far(point.out),
    }))
    // A line that is seen by itself keeps its own color: that is what is being chosen.
    if (layer.stroke === null || layer.strokeWidth * view.scale < 1) {
        const line = curveOf(shown, layer.closed)
        canvas.drawPath(line, strokePaint('#ffffff99', 3))
        canvas.drawPath(line, strokePaint(accent, 1.5))
    }
    for (const { index, at } of shownHandles(points, layer.closed, picked)) {
        const foot = shown[index]!
        const end = toScreen(view, at)
        for (const paint of [strokePaint('#ffffff99', 3), strokePaint(accent, 1.5)])
            canvas.drawLine(foot.x, foot.y, end.x, end.y, paint)
        dot(canvas, end, 5, accent)
    }
    shown.forEach((point, index) => {
        const on = picked.includes(index)
        const half = on ? 7 : 5.5
        const [inside, edge] = on ? [accent, '#ffffff'] : ['#ffffff', accent]
        if (isSmooth(point)) {
            canvas.drawCircle(point.x, point.y, half, fillPaint(inside))
            canvas.drawCircle(point.x, point.y, half, strokePaint(edge, 2))
            return
        }
        const square = Skia.XYWHRect(point.x - half, point.y - half, half * 2, half * 2)
        canvas.drawRect(square, fillPaint(inside))
        canvas.drawRect(square, strokePaint(edge, 2))
    })
}

/** The area a finger draws around points to pick them. */
export function paintMarquee(canvas: SkCanvas, area: Bounds, view: View, accent: string): void {
    const { x, y } = toScreen(view, area)
    const rect = Skia.XYWHRect(x, y, area.width * view.scale, area.height * view.scale)
    canvas.drawRect(rect, fillPaint(`${accent}22`))
    canvas.drawRect(rect, strokePaint(accent, 1.5))
}

export function paintGuides(canvas: SkCanvas, guides: Guides, page: Size, view: View): void {
    const paint = strokePaint(GUIDE, 1)
    const start = toScreen(view, { x: 0, y: 0 })
    const end = toScreen(view, { x: page.width, y: page.height })
    for (const x of guides.vertical) {
        const at = view.x + x * view.scale
        canvas.drawLine(at, start.y, at, end.y, paint)
    }
    for (const y of guides.horizontal) {
        const at = view.y + y * view.scale
        canvas.drawLine(start.x, at, end.x, at, paint)
    }
}

/** The frame of a crop, its thirds, and marks large enough for a finger. */
export function paintFrame(
    canvas: SkCanvas,
    state: CropState,
    natural: Size,
    view: View,
    active: boolean
): void {
    const { box } = state
    const at = (x: number, y: number) =>
        toScreen(view, fromLocal(box, { x: box.width * x, y: box.height * y }))
    canvas.drawPath(
        polygon(pictureCorners(state, natural).map(corner => toScreen(view, corner))),
        strokePaint('#ffffff40', 1)
    )
    const thirds = strokePaint(active ? '#ffffffb3' : '#ffffff4d', 1)
    for (const share of [1 / 3, 2 / 3]) {
        const lines = [
            [at(share, 0), at(share, 1)],
            [at(0, share), at(1, share)],
        ] as const
        for (const [a, b] of lines) canvas.drawLine(a.x, a.y, b.x, b.y, thirds)
    }
    canvas.drawPath(
        polygon(boxCorners(box).map(corner => toScreen(view, corner))),
        strokePaint('#ffffff', 1.5)
    )
    const arm = Math.min(26, (Math.min(box.width, box.height) * view.scale) / 3) / view.scale
    const { width: w, height: h } = box
    const marks: [number, number][][] = [
        [
            [0, arm],
            [0, 0],
            [arm, 0],
        ],
        [
            [w - arm, 0],
            [w, 0],
            [w, arm],
        ],
        [
            [w, h - arm],
            [w, h],
            [w - arm, h],
        ],
        [
            [arm, h],
            [0, h],
            [0, h - arm],
        ],
        [
            [w / 2 - arm / 2, 0],
            [w / 2 + arm / 2, 0],
        ],
        [
            [w / 2 - arm / 2, h],
            [w / 2 + arm / 2, h],
        ],
        [
            [0, h / 2 - arm / 2],
            [0, h / 2 + arm / 2],
        ],
        [
            [w, h / 2 - arm / 2],
            [w, h / 2 + arm / 2],
        ],
    ]
    const shadow = strokePaint('#00000059', 7)
    const mark = strokePaint('#ffffff', 4)
    for (const paint of [shadow, mark]) {
        paint.setStrokeCap(StrokeCap.Round)
        for (const points of marks) {
            const line = points.map(([x, y]) => toScreen(view, fromLocal(box, { x, y })))
            canvas.drawPath(polygon(line, false), paint)
        }
    }
}
