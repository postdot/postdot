import { useImperativeHandle, useRef, useState, type PointerEvent, type Ref } from 'react'

import {
    pictureCorners,
    resizeFrame,
    slide,
    splitAngle,
    straighten,
    type CropState,
} from '../model/crop'
import {
    boxCenter,
    boxCorners,
    fromLocal,
    hitHandle,
    normalizeDegrees,
    pointerAngleDeg,
    resizeCursor,
    rotationCursor,
    type Point,
    type ResizeHandle,
} from '../model/geometry'
import type { ImageDocument, ImageLayer, Size } from '../model/image-document'
import type { History } from '../model/use-history'
import type { ImageCanvasHandle } from './image-canvas'
import type { LayerImages } from './layer-images'
import { paintCrop, paintTransparency } from './paint'
import { useCanvasPainting, useCanvasSurface, type CanvasView } from './use-canvas-view'

const EDGES: ResizeHandle[] = ['top', 'right', 'bottom', 'left']

/** The picture around its frame: drag the frame's edges, the picture itself, or turn it. */
export function CropCanvas({
    ref,
    document,
    layer,
    natural,
    images,
    history,
    canvasView,
}: {
    readonly ref: Ref<ImageCanvasHandle>
    readonly document: ImageDocument
    readonly layer: ImageLayer
    readonly natural: Size
    readonly images: LayerImages
    readonly history: History<CropState>
    readonly canvasView: CanvasView
}) {
    const { view, setView, zoomTo } = canvasView
    const state = history.document
    const container = useRef<HTMLDivElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const pointers = useRef(new Map<number, Point>())
    const pinch = useRef<{ distance: number; scale: number } | null>(null)
    const gesture = useRef<{
        cursor: string
        move: (point: Point, event: PointerEvent, screen: Point) => void
    } | null>(null)
    const [active, setActive] = useState(false)

    useCanvasSurface(container, canvasView)
    useCanvasPainting(
        canvas,
        canvasView,
        ctx => {
            // Transparent pictures show the board inside the frame only.
            const corners = boxCorners(state.box)
            ctx.save()
            ctx.beginPath()
            for (const corner of corners) ctx.lineTo(corner.x, corner.y)
            ctx.clip()
            const xs = corners.map(corner => corner.x)
            const ys = corners.map(corner => corner.y)
            ctx.translate(Math.min(...xs), Math.min(...ys))
            ctx.scale(1 / view.scale, 1 / view.scale)
            paintTransparency(
                ctx,
                (Math.max(...xs) - Math.min(...xs)) * view.scale,
                (Math.max(...ys) - Math.min(...ys)) * view.scale
            )
            ctx.restore()
            paintCrop(ctx, document, layer, state, natural, images.preview)
        },
        [document, layer, state, natural, images]
    )

    function finish(commit: boolean) {
        if (gesture.current === null) return false
        gesture.current = null
        setActive(false)
        if (commit) history.commit()
        else history.cancel()
        return true
    }
    useImperativeHandle(ref, () => ({
        cancelGesture: () => finish(false),
        focus: () => container.current?.focus({ preventScroll: true }),
    }))

    const screenPoint = (event: PointerEvent): Point => {
        const rect = container.current!.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const toPage = (point: Point): Point => ({
        x: (point.x - view.x) / view.scale,
        y: (point.y - view.y) / view.scale,
    })
    const grabbed = (point: Point, touch: boolean) =>
        hitHandle(state.box, point, (touch ? 26 : 12) / view.scale, EDGES)

    function start(event: PointerEvent, point: Point, screen: Point): typeof gesture.current {
        if (event.button === 1) {
            return {
                cursor: 'grabbing',
                move: (_point, _event, to) =>
                    setView({ ...view, x: view.x + to.x - screen.x, y: view.y + to.y - screen.y }),
            }
        }
        const hit = grabbed(point, event.pointerType === 'touch')
        history.begin()
        const origin = history.read()
        if (hit?.mode === 'resize')
            return {
                cursor: resizeCursor(hit.handle, state.box.rotation),
                move: (to, moving) =>
                    history.preview(() =>
                        resizeFrame(
                            origin,
                            natural,
                            hit.handle,
                            to,
                            origin.ratio !== null || moving.shiftKey
                        )
                    ),
            }
        if (hit?.mode === 'rotate') {
            const center = boxCenter(origin.box)
            const from = pointerAngleDeg(center, point)
            const { fine } = splitAngle(origin.frame.angle)
            return {
                cursor: rotationCursor(hit.handle, state.box.rotation),
                move: to => {
                    const turned = normalizeDegrees(pointerAngleDeg(center, to) - from)
                    const next = Math.round((fine + turned) * 2) / 2
                    history.preview(() =>
                        straighten(origin, natural, Math.abs(next) < 0.8 ? 0 : next)
                    )
                },
            }
        }
        return {
            cursor: 'grabbing',
            move: to =>
                history.preview(() => slide(origin, natural, to.x - point.x, to.y - point.y)),
        }
    }

    const line = (points: Point[]) =>
        points
            .map(point => `${view.x + point.x * view.scale},${view.y + point.y * view.scale}`)
            .join(' ')
    const { box } = state
    const at = (x: number, y: number) => fromLocal(box, { x: box.width * x, y: box.height * y })
    const thirds = [1 / 3, 2 / 3].flatMap(share => [
        [at(share, 0), at(share, 1)],
        [at(0, share), at(1, share)],
    ])
    // Corners as brackets and edges as bars, outside the frame so they hide nothing.
    const length = Math.min(22, (Math.min(box.width, box.height) * view.scale) / 3)
    const px = 1 / view.scale
    const arm = length * px
    const out = 1.5 * px
    const mark = (points: [number, number][]) =>
        line(points.map(([x, y]) => fromLocal(box, { x, y })))
    const { width: w, height: h } = box
    const marks = [
        mark([
            [-out, arm],
            [-out, -out],
            [arm, -out],
        ]),
        mark([
            [w - arm, -out],
            [w + out, -out],
            [w + out, arm],
        ]),
        mark([
            [w + out, h - arm],
            [w + out, h + out],
            [w - arm, h + out],
        ]),
        mark([
            [arm, h + out],
            [-out, h + out],
            [-out, h - arm],
        ]),
        mark([
            [w / 2 - arm / 2, -out],
            [w / 2 + arm / 2, -out],
        ]),
        mark([
            [w / 2 - arm / 2, h + out],
            [w / 2 + arm / 2, h + out],
        ]),
        mark([
            [-out, h / 2 - arm / 2],
            [-out, h / 2 + arm / 2],
        ]),
        mark([
            [w + out, h / 2 - arm / 2],
            [w + out, h / 2 + arm / 2],
        ]),
    ]

    return (
        <div
            ref={container}
            dir="ltr"
            tabIndex={-1}
            data-image-canvas="true"
            data-image-crop="true"
            className="absolute inset-0 touch-none overflow-clip outline-none select-none"
            onPointerDown={event => {
                container.current!.focus({ preventScroll: true })
                event.preventDefault()
                if (event.button === 2) return
                const screen = screenPoint(event)
                pointers.current.set(event.pointerId, screen)
                event.currentTarget.setPointerCapture(event.pointerId)
                if (pointers.current.size === 2) {
                    finish(false)
                    const [a, b] = [...pointers.current.values()] as [Point, Point]
                    pinch.current = {
                        distance: Math.hypot(a.x - b.x, a.y - b.y),
                        scale: view.scale,
                    }
                    return
                }
                if (pointers.current.size > 2) return
                gesture.current = start(event, toPage(screen), screen)
                setActive(true)
            }}
            onPointerMove={event => {
                const screen = screenPoint(event)
                const point = toPage(screen)
                if (pointers.current.has(event.pointerId))
                    pointers.current.set(event.pointerId, screen)
                if (pinch.current !== null && pointers.current.size === 2) {
                    const [a, b] = [...pointers.current.values()] as [Point, Point]
                    const { scale, distance } = pinch.current
                    zoomTo((scale * Math.hypot(a.x - b.x, a.y - b.y)) / distance, {
                        x: (a.x + b.x) / 2,
                        y: (a.y + b.y) / 2,
                    })
                    return
                }
                gesture.current?.move(point, event, screen)
                const hit = grabbed(point, false)
                container.current!.style.cursor =
                    gesture.current?.cursor ??
                    (hit?.mode === 'resize'
                        ? resizeCursor(hit.handle, box.rotation)
                        : hit
                          ? rotationCursor(hit.handle, box.rotation)
                          : 'grab')
            }}
            onPointerUp={event => {
                pointers.current.delete(event.pointerId)
                if (pinch.current !== null) {
                    if (pointers.current.size < 2) pinch.current = null
                    return
                }
                finish(true)
            }}
            onPointerCancel={event => {
                pointers.current.delete(event.pointerId)
                pinch.current = null
                finish(false)
            }}>
            <canvas ref={canvas} className="absolute inset-0 size-full" />
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
                <polygon
                    points={line(pictureCorners(state, natural))}
                    className="fill-none stroke-foreground/25"
                />
                {thirds.map((points, index) => (
                    <polyline
                        key={index}
                        points={line(points)}
                        className={active ? 'stroke-white/70' : 'stroke-white/30'}
                    />
                ))}
                <polygon
                    points={line(boxCorners(box))}
                    className="fill-none stroke-primary"
                    strokeWidth={1.5}
                />
                {marks.map(points => (
                    <g key={points} className="fill-none" strokeLinecap="square">
                        <polyline points={points} stroke="white" strokeWidth={6} />
                        <polyline
                            points={points}
                            className="stroke-primary dark:stroke-[#2457d6]"
                            strokeWidth={3}
                        />
                    </g>
                ))}
            </svg>
        </div>
    )
}
