import {
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
    type PointerEvent,
    type Ref,
} from 'react'

import * as m from '@/paraglide/messages.js'

import {
    boundsOf,
    boxContains,
    boxCenter,
    boxCorners,
    fromLocal,
    hitHandle,
    intersects,
    NO_GUIDES,
    pointerAngleDeg,
    resizeCursor,
    resizePlacedBox,
    rotatePlacedBox,
    rotationCursor,
    rotationForPointer,
    snapBounds,
    snapRotationDegrees,
    type Bounds,
    type Guides,
    type PlacedBox,
    type Point,
    type ResizeHandle,
} from './geometry'
import {
    basePhoto,
    createShape,
    createText,
    isOpenShape,
    MAX_LAYERS,
    scaledType,
    type ImageDocument,
    type Layer,
    type LayerPatch,
    type ShapeKind,
    type ShapeLayer,
    type TextLayer,
} from './image-document'
import { paintDocument, paintTransparency } from './paint'
import { fitText, fontWeight, layerHeight, layoutText } from './text-layout'
import type { CanvasView } from './use-canvas-view'
import type { DocumentHistory } from './use-document-history'
import type { LayerImages } from './use-layer-images'

export type Tool = 'select' | 'hand' | 'text' | ShapeKind

export interface ImageCanvasHandle {
    /** Abandons the drag in progress; false when there is none. */
    cancelGesture: () => boolean
}

interface ImageCanvasProps {
    readonly ref: Ref<ImageCanvasHandle>
    readonly history: DocumentHistory
    readonly images: LayerImages
    /** Changes when pixels or fonts arrive and the page must be drawn again. */
    readonly version: number
    readonly canvasView: CanvasView
    readonly tool: Tool
    readonly panning: boolean
    readonly selection: readonly string[]
    readonly editingId: string | null
    readonly ink: string
    readonly accent: string
    readonly onSelect: (ids: string[]) => void
    readonly onToolDone: () => void
    readonly onEditText: (id: string, before?: ImageDocument) => void
    readonly onTextChange: (id: string, text: string) => void
    readonly onFinishText: () => void
    readonly onCrop: (id: string) => void
}

interface Gesture {
    cursor?: string
    move: (point: Point, event: PointerEvent, screen: Point) => void
    /** `moved` is false for a click. */
    end: (moved: boolean) => void
    cancel: () => void
}

export const boxOf = (layer: Layer): PlacedBox => ({
    x: layer.x,
    y: layer.y,
    width: layer.width,
    height: layerHeight(layer),
    rotation: layer.rotation,
})

export const patchLayers = (
    document: ImageDocument,
    ids: ReadonlySet<string> | readonly string[],
    patch: (layer: Layer) => LayerPatch
): ImageDocument => {
    const set = new Set(ids)
    return {
        ...document,
        layers: document.layers.map(layer =>
            set.has(layer.id) ? ({ ...layer, ...patch(layer) } as Layer) : layer
        ),
    }
}

/** Text only stretches sideways and images keep their proportions. */
function edgesFor(layer: Layer): ResizeHandle[] {
    if (layer.kind === 'text') return ['left', 'right']
    if (layer.kind === 'image') return []
    return ['top', 'right', 'bottom', 'left']
}

const isOpen = (layer: Layer): layer is ShapeLayer =>
    layer.kind === 'shape' && isOpenShape(layer.shape)

function endpoints(layer: ShapeLayer): [Point, Point] {
    const box = boxOf(layer)
    return [
        fromLocal(box, { x: 0, y: box.height / 2 }),
        fromLocal(box, { x: box.width, y: box.height / 2 }),
    ]
}

function between(from: Point, to: Point, straight: boolean) {
    const angle = pointerAngleDeg(from, to)
    return {
        ...from,
        width: Math.max(1, Math.hypot(to.x - from.x, to.y - from.y)),
        height: 0,
        rotation: straight ? snapRotationDegrees(angle) : angle,
    }
}

export function ImageCanvas({
    ref,
    history,
    images,
    version,
    canvasView,
    tool,
    panning,
    selection,
    editingId,
    ink,
    accent,
    onSelect,
    onToolDone,
    onEditText,
    onTextChange,
    onFinishText,
    onCrop,
}: ImageCanvasProps) {
    const { view, area, setArea, setView, zoomTo } = canvasView
    const { document: doc } = history
    const container = useRef<HTMLDivElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const gesture = useRef<(Gesture & { start: Point; moved: boolean; slop: number }) | null>(null)
    const pointers = useRef(new Map<number, Point>())
    const pinch = useRef<{ distance: number; center: Point; scale: number } | null>(null)
    const [guides, setGuides] = useState<Guides>(NO_GUIDES)
    const [marquee, setMarquee] = useState<Bounds | null>(null)
    const [hoverId, setHoverId] = useState<string | null>(null)
    const [turning, setTurning] = useState(false)

    useLayoutEffect(() => {
        const node = container.current!
        const measure = () => setArea({ width: node.clientWidth, height: node.clientHeight })
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        measure()
        return () => observer.disconnect()
    }, [setArea])

    useLayoutEffect(() => {
        const node = canvas.current!
        const ratio = window.devicePixelRatio || 1
        const width = Math.round(area.width * ratio)
        const height = Math.round(area.height * ratio)
        // Resizing clears and reallocates the bitmap: only when it really changed.
        if (node.width !== width) node.width = width
        if (node.height !== height) node.height = height
        const frame = requestAnimationFrame(() => {
            const ctx = node.getContext('2d')!
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
            ctx.clearRect(0, 0, area.width, area.height)
            if (doc.page.color === null || doc.page.color.length > 7) {
                ctx.save()
                ctx.translate(view.x, view.y)
                paintTransparency(ctx, doc.page.width * view.scale, doc.page.height * view.scale)
                ctx.restore()
            }
            ctx.translate(view.x, view.y)
            ctx.scale(view.scale, view.scale)
            paintDocument(ctx, doc, layer => images.get(layer))
        })
        return () => cancelAnimationFrame(frame)
    }, [doc, view, area, images, version])

    // React attaches wheel listeners as passive, which could not stop the page zoom.
    useEffect(() => {
        const node = container.current!
        const wheel = (event: WheelEvent) => {
            event.preventDefault()
            const rect = node.getBoundingClientRect()
            if (event.ctrlKey || event.metaKey) {
                const by = Math.min(50, Math.max(-50, event.deltaY))
                zoomTo(view.scale * Math.exp(-by * 0.008), {
                    x: event.clientX - rect.left,
                    y: event.clientY - rect.top,
                })
                return
            }
            const unit = event.deltaMode === 1 ? 16 : 1
            const [dx, dy] =
                event.shiftKey && event.deltaX === 0
                    ? [event.deltaY, 0]
                    : [event.deltaX, event.deltaY]
            setView({ ...view, x: view.x - dx * unit, y: view.y - dy * unit })
        }
        node.addEventListener('wheel', wheel, { passive: false })
        return () => node.removeEventListener('wheel', wheel)
    }, [view, setView, zoomTo])

    function stopGesture() {
        gesture.current = null
        setGuides(NO_GUIDES)
        setMarquee(null)
        setTurning(false)
    }

    function cancelGesture() {
        if (gesture.current === null) return false
        gesture.current.cancel()
        stopGesture()
        return true
    }
    useImperativeHandle(ref, () => ({ cancelGesture }))

    const screenPoint = (event: { clientX: number; clientY: number }): Point => {
        const rect = container.current!.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const toPage = (point: Point): Point => ({
        x: (point.x - view.x) / view.scale,
        y: (point.y - view.y) / view.scale,
    })
    const px = (screenPixels: number) => screenPixels / view.scale

    function hitLayer(point: Point): Layer | null {
        return (
            history.read().layers.findLast(layer => {
                if (layer.hidden || layer.locked) return false
                const slack = isOpen(layer) ? Math.max(layer.strokeWidth / 2, px(8)) : 0
                return boxContains(boxOf(layer), point, slack)
            }) ?? null
        )
    }

    function hitSelection(point: Point, touch: boolean) {
        const layer = history.read().layers.find(item => item.id === selection[0])
        if (selection.length !== 1 || !layer || layer.locked || layer.hidden || editingId)
            return null
        const reach = px(touch ? 24 : 9)
        if (isOpen(layer)) {
            const index = endpoints(layer).findIndex(
                end => Math.hypot(end.x - point.x, end.y - point.y) <= Math.max(reach, px(10))
            )
            return index < 0 ? null : { layer, end: index as 0 | 1 }
        }
        const hit = hitHandle(boxOf(layer), point, reach, edgesFor(layer))
        return hit && { layer, hit }
    }

    const otherBounds = (source: ImageDocument, ids: ReadonlySet<string>): Bounds[] => [
        { x: 0, y: 0, width: source.page.width, height: source.page.height },
        ...source.layers
            .filter(layer => !ids.has(layer.id) && !layer.hidden && layer !== basePhoto(source))
            .map(layer => boundsOf([boxOf(layer)])),
    ]

    function moveLayers(ids: string[], start: Point, clicked: Layer, touch: boolean): Gesture {
        let moving = new Set(ids)
        let source = history.read()
        let bounds: Bounds | null = null
        let others: Bounds[] = []
        const wasSelected = selection.includes(clicked.id)
        return {
            move: (point, event) => {
                if (bounds === null) {
                    history.begin()
                    if (event.altKey && source.layers.length + ids.length <= MAX_LAYERS) {
                        const copies = source.layers
                            .filter(layer => moving.has(layer.id))
                            .map(layer => ({ ...layer, id: crypto.randomUUID() }))
                        source = { ...source, layers: [...source.layers, ...copies] }
                        moving = new Set(copies.map(copy => copy.id))
                        onSelect([...moving])
                    }
                    bounds = boundsOf(
                        source.layers.filter(layer => moving.has(layer.id)).map(boxOf)
                    )
                    others = otherBounds(source, moving)
                }
                let dx = Math.round(point.x - start.x)
                let dy = Math.round(point.y - start.y)
                if (event.shiftKey) {
                    if (Math.abs(dx) > Math.abs(dy)) dy = 0
                    else dx = 0
                }
                if (!event.ctrlKey && !event.metaKey) {
                    const snap = snapBounds(
                        { ...bounds, x: bounds.x + dx, y: bounds.y + dy },
                        others,
                        px(6)
                    )
                    dx += snap.dx
                    dy += snap.dy
                    setGuides(snap.guides)
                } else setGuides(NO_GUIDES)
                history.preview(() =>
                    patchLayers(source, moving, layer => ({ x: layer.x + dx, y: layer.y + dy }))
                )
            },
            end: moved => {
                if (moved) return history.commit()
                // A second tap on a selected text opens it: double taps are hard to hit.
                if (touch && wasSelected && clicked.kind === 'text') onEditText(clicked.id)
                else if (ids.length > 1) onSelect([clicked.id])
            },
            cancel: () => history.cancel(),
        }
    }

    function resizeLayer(layer: Layer, handle: ResizeHandle): Gesture {
        const start = boxOf(layer)
        const corner = handle.includes('-')
        const others = otherBounds(history.read(), new Set([layer.id]))
        history.begin()
        return {
            cursor: resizeCursor(handle, layer.rotation),
            move: (point, event) => {
                const keepRatio = corner && (layer.kind !== 'shape' || event.shiftKey)
                let to = point
                if (layer.rotation === 0 && !keepRatio && !event.ctrlKey && !event.metaKey) {
                    const snap = snapBounds({ ...point, width: 0, height: 0 }, others, px(6))
                    to = { x: point.x + snap.dx, y: point.y + snap.dy }
                    setGuides({
                        vertical: /left|right/u.test(handle) ? snap.guides.vertical : [],
                        horizontal: /top|bottom/u.test(handle) ? snap.guides.horizontal : [],
                    })
                }
                const box = resizePlacedBox(start, handle, to, {
                    keepRatio,
                    minWidth: layer.kind === 'text' && !corner ? layer.fontSize * 0.5 : 4,
                    minHeight: 4,
                })
                history.preview(current =>
                    patchLayers(current, [layer.id], () => {
                        const { rotation: _, height, ...placed } = box
                        if (layer.kind !== 'text') return { ...placed, height }
                        return corner
                            ? { ...placed, ...scaledType(layer, box.width / start.width) }
                            : { ...placed, autoWidth: false }
                    })
                )
            },
            end: () => history.commit(),
            cancel: () => history.cancel(),
        }
    }

    function rotateLayer(layer: Layer, handle: Parameters<typeof rotationCursor>[0], from: Point) {
        const start = boxOf(layer)
        const center = boxCenter(start)
        const startAngle = pointerAngleDeg(center, from)
        history.begin()
        setTurning(true)
        const active: Gesture = {
            cursor: rotationCursor(handle, layer.rotation),
            move: (point, event) => {
                const free = rotationForPointer(
                    center,
                    point,
                    startAngle,
                    layer.rotation,
                    event.shiftKey
                )
                // Level is what people aim for: hold it within two degrees.
                const level = Math.round(free / 90) * 90
                const { x, y, rotation } = rotatePlacedBox(
                    start,
                    Math.abs(free - level) < 2 ? level : Math.round(free)
                )
                active.cursor = rotationCursor(handle, rotation)
                history.preview(current =>
                    patchLayers(current, [layer.id], () => ({ x, y, rotation }))
                )
            },
            end: () => history.commit(),
            cancel: () => history.cancel(),
        }
        return active
    }

    function moveEndpoint(layer: ShapeLayer, end: 0 | 1): Gesture {
        const ends = endpoints(layer)
        history.begin()
        return {
            cursor: 'crosshair',
            move: (point, event) => {
                const other = ends[end === 0 ? 1 : 0]
                const line = between(other, point, event.shiftKey)
                if (end === 1) {
                    history.preview(current => patchLayers(current, [layer.id], () => line))
                    return
                }
                // Dragging the tail: the head stays, so the box starts at the new tail.
                const tail = fromLocal(line, { x: line.width, y: 0 })
                history.preview(current =>
                    patchLayers(current, [layer.id], () => between(tail, other, false))
                )
            },
            end: () => history.commit(),
            cancel: () => history.cancel(),
        }
    }

    function drawShape(shape: ShapeKind, start: Point): Gesture {
        const before = history.read()
        const layer = createShape(shape, accent, {
            strokeWidth: Math.max(2, Math.round(before.page.width / 160)),
        })
        const place = (box: Partial<ShapeLayer>) =>
            history.preview(() => ({ ...before, layers: [...before.layers, { ...layer, ...box }] }))
        history.begin()
        return {
            cursor: 'crosshair',
            move: (point, event) => {
                if (isOpenShape(shape)) return place(between(start, point, event.shiftKey))
                let width = Math.abs(point.x - start.x)
                let height = Math.abs(point.y - start.y)
                if (event.shiftKey) width = height = Math.max(width, height)
                place({
                    x: Math.round(point.x < start.x ? start.x - width : start.x),
                    y: Math.round(point.y < start.y ? start.y - height : start.y),
                    width: Math.max(1, Math.round(width)),
                    height: Math.max(1, Math.round(height)),
                })
            },
            end: moved => {
                if (!moved) {
                    const size = Math.round(Math.min(before.page.width, before.page.height) / 4)
                    const height = isOpenShape(shape) ? 0 : size
                    place({
                        x: Math.round(start.x - size / 2),
                        y: Math.round(start.y - height / 2),
                        width: size,
                        height,
                    })
                }
                history.commit()
                onSelect([layer.id])
                onToolDone()
            },
            cancel: () => {
                history.cancel()
                onToolDone()
            },
        }
    }

    function drawText(start: Point): Gesture {
        const before = history.read()
        const fontSize = Math.max(16, Math.round(before.page.width / 15))
        let box: Bounds | null = null
        return {
            cursor: 'text',
            move: point => {
                box = {
                    x: Math.min(start.x, point.x),
                    y: Math.min(start.y, point.y),
                    width: Math.abs(point.x - start.x),
                    height: Math.abs(point.y - start.y),
                }
                setMarquee(box)
            },
            end: () => {
                const layer = createText({ fontSize, color: ink })
                const wide = box !== null && box.width > fontSize
                const placed: TextLayer = {
                    ...layer,
                    x: Math.round(wide ? box!.x : start.x),
                    y: Math.round(wide ? box!.y : start.y - (fontSize * layer.lineHeight) / 2),
                    width: wide ? Math.round(box!.width) : 0,
                    autoWidth: !wide,
                }
                history.update(
                    current => ({ ...current, layers: [...current.layers, fitText(placed)] }),
                    `text ${layer.id}`
                )
                onSelect([layer.id])
                onToolDone()
                onEditText(layer.id, before)
            },
            cancel: onToolDone,
        }
    }

    function selectArea(start: Point, extend: boolean): Gesture {
        const kept = extend ? selection : []
        return {
            move: point => {
                const box = {
                    x: Math.min(start.x, point.x),
                    y: Math.min(start.y, point.y),
                    width: Math.abs(point.x - start.x),
                    height: Math.abs(point.y - start.y),
                }
                setMarquee(box)
                const inside = history
                    .read()
                    .layers.filter(
                        layer =>
                            !layer.hidden &&
                            !layer.locked &&
                            intersects(boundsOf([boxOf(layer)]), box)
                    )
                    .map(layer => layer.id)
                onSelect([...new Set([...kept, ...inside])])
            },
            end: moved => {
                if (!moved && !extend) onSelect([])
            },
            cancel: () => onSelect([...kept]),
        }
    }

    function pan(start: Point): Gesture {
        return {
            cursor: 'grabbing',
            move: (_point, _event, screen) =>
                setView({
                    ...view,
                    x: view.x + screen.x - start.x,
                    y: view.y + screen.y - start.y,
                }),
            end: moved => {
                if (!moved && tool === 'select') onSelect([])
            },
            cancel: () => setView(view),
        }
    }

    function pressed(event: PointerEvent, point: Point, screen: Point): Gesture | null {
        const touch = event.pointerType === 'touch'
        if (event.button === 1 || panning || tool === 'hand') return pan(screen)
        if (event.button !== 0) return null
        const { layers } = history.read()
        if (tool === 'text') {
            const under = hitLayer(point)
            if (under?.kind === 'text') {
                onToolDone()
                onSelect([under.id])
                onEditText(under.id)
                return null
            }
            return layers.length < MAX_LAYERS ? drawText(point) : null
        }
        if (tool !== 'select') return layers.length < MAX_LAYERS ? drawShape(tool, point) : null
        const grabbed = hitSelection(point, touch)
        if (grabbed?.end !== undefined) return moveEndpoint(grabbed.layer, grabbed.end)
        if (grabbed?.hit)
            return grabbed.hit.mode === 'rotate'
                ? rotateLayer(grabbed.layer, grabbed.hit.handle, point)
                : resizeLayer(grabbed.layer, grabbed.hit.handle)
        const layer = hitLayer(point)
        if (layer === null) return touch ? pan(screen) : selectArea(point, event.shiftKey)
        if (event.shiftKey) {
            const ids = selection.includes(layer.id)
                ? selection.filter(id => id !== layer.id)
                : [...selection, layer.id]
            onSelect(ids)
            return ids.includes(layer.id) ? moveLayers(ids, point, layer, touch) : null
        }
        const ids = selection.includes(layer.id) ? [...selection] : [layer.id]
        const active = moveLayers(ids, point, layer, touch)
        if (!selection.includes(layer.id)) onSelect(ids)
        return active
    }

    function onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.target instanceof HTMLTextAreaElement) return
        if (editingId !== null) onFinishText()
        // Focus leaves the fields of the panels, so shortcuts reach the canvas.
        container.current!.focus({ preventScroll: true })
        event.preventDefault()
        const screen = screenPoint(event)
        const point = toPage(screen)
        if (event.button === 2) {
            const under = hitLayer(point)
            if (under === null) onSelect([])
            else if (!selection.includes(under.id)) onSelect([under.id])
            return
        }
        pointers.current.set(event.pointerId, screen)
        event.currentTarget.setPointerCapture(event.pointerId)
        if (pointers.current.size === 2) {
            cancelGesture()
            const [a, b] = [...pointers.current.values()] as [Point, Point]
            pinch.current = {
                distance: Math.hypot(a.x - b.x, a.y - b.y),
                center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
                scale: view.scale,
            }
            return
        }
        if (pointers.current.size > 2) return
        const active = pressed(event, point, screen)
        gesture.current = active && {
            ...active,
            start: screen,
            moved: false,
            slop: event.pointerType === 'touch' ? 6 : 3,
        }
    }

    function hoverCursor(point: Point): string {
        if (panning || tool === 'hand') return 'grab'
        if (tool === 'text') return 'text'
        if (tool !== 'select') return 'crosshair'
        const grabbed = hitSelection(point, false)
        if (grabbed?.end !== undefined) return 'crosshair'
        if (grabbed?.hit)
            return grabbed.hit.mode === 'rotate'
                ? rotationCursor(grabbed.hit.handle, grabbed.layer.rotation)
                : resizeCursor(grabbed.hit.handle, grabbed.layer.rotation)
        return hitLayer(point) ? 'move' : 'default'
    }

    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const screen = screenPoint(event)
        const point = toPage(screen)
        if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, screen)
        if (pinch.current !== null && pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()] as [Point, Point]
            const from = pinch.current
            const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
            const scale = (from.scale * Math.hypot(a.x - b.x, a.y - b.y)) / from.distance
            const shift = { x: center.x - from.center.x, y: center.y - from.center.y }
            pinch.current = { ...from, center }
            zoomTo(scale, center)
            setView(current => {
                const now = current ?? view
                return { ...now, x: now.x + shift.x, y: now.y + shift.y }
            })
            return
        }
        const active = gesture.current
        if (active === null) {
            if (event.target instanceof HTMLTextAreaElement) return
            container.current!.style.cursor = hoverCursor(point)
            const under = tool === 'select' && !panning ? hitLayer(point) : null
            if ((under?.id ?? null) !== hoverId) setHoverId(under?.id ?? null)
            return
        }
        const distance = Math.hypot(screen.x - active.start.x, screen.y - active.start.y)
        if (!active.moved && distance < active.slop) return
        active.moved = true
        active.move(point, event, screen)
        container.current!.style.cursor = active.cursor ?? 'default'
    }

    function onPointerUp(event: PointerEvent<HTMLDivElement>) {
        pointers.current.delete(event.pointerId)
        if (pinch.current !== null) {
            if (pointers.current.size < 2) pinch.current = null
            return
        }
        const active = gesture.current
        if (active === null) return
        stopGesture()
        if (event.type === 'pointercancel') active.cancel()
        else active.end(active.moved)
    }

    function onDoubleClick(event: { clientX: number; clientY: number; target: EventTarget }) {
        if (event.target instanceof HTMLTextAreaElement || tool !== 'select') return
        const layer = hitLayer(toPage(screenPoint(event))) ?? basePhoto(history.read())
        if (layer?.kind === 'text') onEditText(layer.id)
        else if (layer?.kind === 'image') onCrop(layer.id)
    }

    const editing = doc.layers.find(
        (layer): layer is TextLayer => layer.id === editingId && layer.kind === 'text'
    )
    const onScreen = (point: Point) =>
        `${view.x + point.x * view.scale},${view.y + point.y * view.scale}`
    const outline = (layer: Layer) => boxCorners(boxOf(layer)).map(onScreen).join(' ')
    const selected = doc.layers.filter(layer => selection.includes(layer.id) && !layer.hidden)
    const single = selected.length === 1 ? selected[0]! : null
    const hovered =
        gesture.current === null && !selection.includes(hoverId ?? '')
            ? doc.layers.find(layer => layer.id === hoverId)
            : undefined
    const badge = selected.length > 0 && !editing ? boundsOf(selected.map(boxOf)) : null

    return (
        <div
            ref={container}
            dir="ltr"
            tabIndex={-1}
            data-image-canvas="true"
            className="absolute inset-0 touch-none overflow-clip outline-none select-none"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => setHoverId(null)}
            onDoubleClick={onDoubleClick}>
            <canvas ref={canvas} className="absolute inset-0 size-full" />
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
                {hovered ? (
                    <polygon
                        points={outline(hovered)}
                        className="fill-none stroke-primary"
                        strokeWidth={1.5}
                    />
                ) : null}
                {guides.vertical.map(x => (
                    <line
                        key={`x${x}`}
                        x1={view.x + x * view.scale}
                        x2={view.x + x * view.scale}
                        y1={view.y}
                        y2={view.y + doc.page.height * view.scale}
                        className="stroke-destructive"
                    />
                ))}
                {guides.horizontal.map(y => (
                    <line
                        key={`y${y}`}
                        x1={view.x}
                        x2={view.x + doc.page.width * view.scale}
                        y1={view.y + y * view.scale}
                        y2={view.y + y * view.scale}
                        className="stroke-destructive"
                    />
                ))}
                {selected.map(layer =>
                    isOpen(layer) && single ? null : (
                        <polygon
                            key={layer.id}
                            points={outline(layer)}
                            className="fill-none stroke-primary"
                            strokeWidth={editing ? 1 : 1.5}
                        />
                    )
                )}
                {single && !editing && !single.locked
                    ? (isOpen(single) ? endpoints(single) : boxCorners(boxOf(single))).map(
                          (corner, index) => {
                              const x = view.x + corner.x * view.scale
                              const y = view.y + corner.y * view.scale
                              return (
                                  <rect
                                      key={index}
                                      x={x - 4}
                                      y={y - 4}
                                      width={8}
                                      height={8}
                                      rx={isOpen(single) ? 4 : 1.5}
                                      transform={`rotate(${single.rotation} ${x} ${y})`}
                                      className="fill-white stroke-primary dark:stroke-[#2457d6]"
                                      strokeWidth={1.5}
                                  />
                              )
                          }
                      )
                    : null}
                {marquee ? (
                    <rect
                        x={view.x + marquee.x * view.scale}
                        y={view.y + marquee.y * view.scale}
                        width={marquee.width * view.scale}
                        height={marquee.height * view.scale}
                        className="fill-primary/10 stroke-primary"
                    />
                ) : null}
            </svg>
            {badge ? (
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -translate-x-1/2 rounded-sm bg-primary px-1.5 py-0.5 text-[0.6875rem] leading-none font-medium text-primary-foreground tabular-nums"
                    style={{
                        left: view.x + (badge.x + badge.width / 2) * view.scale,
                        top: view.y + (badge.y + badge.height) * view.scale + 10,
                    }}>
                    {turning && single
                        ? `${Math.round(single.rotation)}°`
                        : single && isOpen(single)
                          ? Math.round(single.width)
                          : single
                            ? `${Math.round(single.width)} × ${Math.round(boxOf(single).height)}`
                            : `${Math.round(badge.width)} × ${Math.round(badge.height)}`}
                </div>
            ) : null}
            {editing ? (
                <TextInput
                    key={editing.id}
                    layer={editing}
                    view={view}
                    onChange={text => onTextChange(editing.id, text)}
                    onFinish={onFinishText}
                />
            ) : null}
        </div>
    )
}

/**
 * The canvas keeps drawing the text while it is typed: this box, laid exactly over
 * it, only brings the caret, the selection and the keyboard.
 */
function TextInput({
    layer,
    view,
    onChange,
    onFinish,
}: {
    readonly layer: TextLayer
    readonly view: { scale: number; x: number; y: number }
    readonly onChange: (text: string) => void
    readonly onFinish: () => void
}) {
    const input = useRef<HTMLTextAreaElement>(null)
    useEffect(() => {
        input.current!.focus({ preventScroll: true })
        input.current!.select()
    }, [])
    const layout = layoutText(layer)
    const blank = layer.text === ''
    const style: CSSProperties = {
        width: layer.autoWidth
            ? (blank ? layer.fontSize * 12 : layout.width) + layer.fontSize * 0.1
            : layer.width,
        height: Math.max(layout.height, layout.lineHeight),
        transform: `translate(${view.x + layer.x * view.scale}px, ${view.y + layer.y * view.scale}px) rotate(${layer.rotation}deg) scale(${view.scale})`,
        fontFamily: `var(--font-canvas-${layer.typeface})`,
        fontSize: layer.fontSize,
        fontWeight: fontWeight(layer),
        fontStyle: layer.italic ? 'italic' : 'normal',
        lineHeight: layer.lineHeight,
        textAlign: layer.align,
        textTransform: layer.uppercase ? 'uppercase' : 'none',
        whiteSpace: layer.autoWidth ? 'pre' : 'pre-wrap',
        overflowWrap: 'anywhere',
        caretColor: layer.color,
        ['--placeholder' as string]: layer.color,
    }
    return (
        <textarea
            ref={input}
            data-image-text-input="true"
            aria-label={m.image_text_placeholder()}
            placeholder={m.image_text_placeholder()}
            spellCheck={false}
            value={layer.text}
            style={style}
            className="absolute top-0 left-0 block origin-top-left resize-none overflow-hidden bg-transparent p-0 text-transparent outline-none select-text placeholder:text-(--placeholder) placeholder:opacity-45 selection:bg-primary/40 selection:text-transparent"
            onChange={event => onChange(event.target.value)}
            onKeyDown={event => {
                event.stopPropagation()
                const done =
                    event.key === 'Escape' ||
                    (event.key === 'Enter' && (event.metaKey || event.ctrlKey))
                if (!done || event.nativeEvent.isComposing) return
                event.preventDefault()
                onFinish()
            }}
        />
    )
}
