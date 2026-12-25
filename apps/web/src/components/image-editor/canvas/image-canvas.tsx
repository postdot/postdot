import {
    basePhoto,
    type Bounds,
    boundsOf,
    boxCenter,
    boxContains,
    boxCorners,
    createBlur,
    createShape,
    createText,
    drawOn,
    followHand,
    fontWeight,
    framePage,
    fromLocal,
    type Guides,
    hitHandle,
    type ImageDocument,
    intersects,
    isOpenShape,
    isSmooth,
    isStrokeTool,
    layerId,
    type Layer,
    type LayerPatch,
    MAX_LAYERS,
    MAX_PAGE_SIZE,
    MIN_PAGE_SIZE,
    NO_GUIDES,
    onDrawing,
    onPath,
    type PlacedBox,
    type Point,
    pointerAngleDeg,
    resizeCursor,
    type ResizeHandle,
    resizePlacedBox,
    rotatePlacedBox,
    rotationCursor,
    rotationForPointer,
    scaledType,
    type ShapeKind,
    type ShapeLayer,
    type StrokeTool,
    snapBounds,
    snapRotationDegrees,
    type TextLayer,
    copyLayers,
    layersBounds,
    patchLayers,
    scaleLayers,
    turnLayers,
    pickBeside,
    pickInside,
    wholeGroup,
    withGroups,
} from '@postdot/image-model'
import { paintDocument, paintTransparency } from '@postdot/image-paint'
import {
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
    type CSSProperties,
    type PointerEvent,
    type Ref,
} from 'react'

import * as m from '@/paraglide/messages.js'

import { fitText, layerHeight, layoutText } from '../model/text-layout'
import type { History } from '../model/use-history'
import type { Pen } from '../model/use-pen'
import type { LayerImages } from './layer-images'
import { Loupe, type LoupeHandle } from './loupe'
import { pathGestures } from './path-gestures'
import { PathOverlay } from './path-overlay'
import { useCanvasPainting, useCanvasSurface, type CanvasView } from './use-canvas-view'

export type Tool = 'select' | 'hand' | 'text' | 'blur' | 'pen' | ShapeKind | StrokeTool

/** What the next stroke looks like, in page pixels. */
export interface StrokeLook {
    readonly color: string
    readonly size: number
}

export interface ImageCanvasHandle {
    /** Abandons the drag in progress; false when there is none. */
    cancelGesture: () => boolean
    /** Picks the page itself, whose edges can then be pulled. */
    pickPage: () => void
    focus: () => void
}

interface ImageCanvasProps {
    readonly ref: Ref<ImageCanvasHandle>
    readonly history: History<ImageDocument>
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
    readonly strokeLook: StrokeLook
    readonly pen: Pen
    readonly onSelect: (ids: string[]) => void
    readonly onToolDone: () => void
    readonly onEditText: (id: string, before?: ImageDocument) => void
    readonly onTextChange: (id: string, text: string) => void
    readonly onFinishText: () => void
    readonly onCrop: (id: string) => void
    readonly onEditPoints: (id: string) => void
    /** While set, a press takes the color under the pointer instead of using a tool. */
    readonly onPickColor: ((color: string) => void) | null
}

export interface Gesture {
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

const EDGES: ResizeHandle[] = ['top', 'right', 'bottom', 'left']

/** Text only stretches sideways and images keep their proportions. */
function edgesFor(layer: Layer): ResizeHandle[] {
    if (layer.kind === 'text') return ['left', 'right']
    if (layer.kind === 'image' || layer.kind === 'vector' || layer.kind === 'drawing') return []
    return EDGES
}

/** Only a pen knows how hard it is pressed: a mouse says one half, whatever the hand does. */
const pressureOf = (event: { pointerType: string; pressure: number }) =>
    event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : null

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
    strokeLook,
    pen,
    onSelect,
    onToolDone,
    onEditText,
    onTextChange,
    onFinishText,
    onCrop,
    onEditPoints,
    onPickColor,
}: ImageCanvasProps) {
    const { view, setView, keep, zoomTo } = canvasView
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
    const [pagePicked, setPagePicked] = useState(false)
    /** The page being pulled, where it would stand on the present one. */
    const [frame, setFrame] = useState<Bounds | null>(null)
    const framing = pagePicked && selection.length === 0 && tool === 'select'
    const loupe = useRef<LoupeHandle>(null)
    const pointAdded = useRef(-Infinity)
    const tip = useRef<HTMLDivElement>(null)
    const drawing = isStrokeTool(tool)
    /** The points of a path have the pointer: no frame, and no other object under it. */
    const pointing = tool === 'pen' || pen.shaped !== null
    const [aimed, setAimed] = useState<{ at: Point; closes: boolean } | null>(null)

    useCanvasSurface(container, canvasView)
    useCanvasPainting(
        canvas,
        canvasView,
        ctx => {
            const shown = frame === null ? doc : framePage(doc, frame)
            if (frame !== null) ctx.translate(frame.x, frame.y)
            const { page } = shown
            if (page.color === null || page.color.length > 7) {
                ctx.save()
                ctx.scale(1 / view.scale, 1 / view.scale)
                paintTransparency(ctx, page.width * view.scale, page.height * view.scale)
                ctx.restore()
            }
            paintDocument(ctx, shown, images.preview)
        },
        [doc, images, version, frame]
    )

    function stopGesture() {
        gesture.current = null
        setGuides(NO_GUIDES)
        setMarquee(null)
        setTurning(false)
        setFrame(null)
    }

    function cancelGesture() {
        if (gesture.current === null) {
            if (framing) setPagePicked(false)
            return framing
        }
        gesture.current.cancel()
        stopGesture()
        return true
    }
    function pickPage() {
        onSelect([])
        onToolDone()
        setPagePicked(true)
    }
    useImperativeHandle(ref, () => ({
        cancelGesture,
        pickPage,
        focus: () => container.current?.focus({ preventScroll: true }),
    }))

    const screenPoint = (event: { clientX: number; clientY: number }): Point => {
        const rect = container.current!.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const toPage = (point: Point): Point => ({
        x: (point.x - view.x) / view.scale,
        y: (point.y - view.y) / view.scale,
    })
    const px = (screenPixels: number) => screenPixels / view.scale

    /** What a press on a layer picks: the widest group beside what was already picked. */
    const picksOf = (layer: Layer, alone = false): string[] =>
        alone ? [layer.id] : pickBeside(history.read(), selection, layer.id)

    /** Several objects are resized and turned as one picture. */
    function severalPicked(): { layers: Layer[]; box: PlacedBox } | null {
        const layers = history
            .read()
            .layers.filter(layer => selection.includes(layer.id) && !layer.hidden)
        const busy = editingId !== null || drawing || pointing
        if (layers.length < 2 || layers.some(layer => layer.locked) || busy) return null
        return { layers, box: { ...layersBounds(layers, layerHeight), rotation: 0 } }
    }

    function transformSeveral(
        { layers, box }: { layers: Layer[]; box: PlacedBox },
        hit: NonNullable<ReturnType<typeof hitHandle>>,
        from: Point
    ): Gesture {
        const center = boxCenter(box)
        const startAngle = pointerAngleDeg(center, from)
        const show = (next: readonly Layer[]) => {
            const byId = new Map(next.map(layer => [layer.id, layer]))
            history.preview(current => ({
                ...current,
                layers: current.layers.map(layer => byId.get(layer.id) ?? layer),
            }))
        }
        const fixed = {
            x: hit.handle.includes('left') ? box.x + box.width : box.x,
            y: hit.handle.includes('top') ? box.y + box.height : box.y,
        }
        history.begin()
        return {
            cursor:
                hit.mode === 'rotate' ? rotationCursor(hit.handle, 0) : resizeCursor(hit.handle, 0),
            move: (point, event) => {
                if (hit.mode === 'rotate') {
                    const angle = rotationForPointer(center, point, startAngle, 0, event.shiftKey)
                    return show(turnLayers(layers, Math.round(angle), center, layerHeight))
                }
                const next = resizePlacedBox(box, hit.handle, point, {
                    keepRatio: true,
                    minWidth: 4,
                    minHeight: 4,
                })
                show(scaleLayers(layers, next.width / box.width, fixed, layerHeight))
            },
            end: () => history.commit(),
            cancel: () => history.cancel(),
        }
    }

    /** The color shown there, or null outside the page. */
    function colorAt(screen: Point): string | null {
        const surface = canvas.current!
        const ratio = surface.width / surface.clientWidth
        const { x, y } = toPage(screen)
        if (x < 0 || y < 0 || x >= doc.page.width || y >= doc.page.height) return null
        const [r, g, b] = surface
            .getContext('2d')!
            .getImageData(Math.floor(screen.x * ratio), Math.floor(screen.y * ratio), 1, 1).data
        return `#${[r!, g!, b!].map(part => part.toString(16).padStart(2, '0')).join('')}`
    }

    function takeColor(start: Point): Gesture {
        let at = start
        const look = (screen: Point) => {
            at = screen
            loupe.current?.show(canvas.current!, screen, colorAt(screen))
        }
        look(start)
        return {
            cursor: 'crosshair',
            move: (_point, _event, screen) => look(screen),
            end: () => {
                const color = colorAt(at)
                if (color !== null) onPickColor?.(color)
            },
            cancel: () => undefined,
        }
    }

    function hitLayer(point: Point): Layer | null {
        return (
            history.read().layers.findLast(layer => {
                if (layer.hidden || layer.locked) return false
                // Between its strokes, a drawing lets through to what is under it.
                if (layer.kind === 'drawing' && !selection.includes(layer.id))
                    return onDrawing(layer, point, px(8))
                // Neither does a path without a fill hold what is inside it.
                if (layer.kind === 'path' && !selection.includes(layer.id))
                    return onPath(layer, point, px(6))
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

    const paths = pathGestures({
        history,
        pen,
        selection,
        stroke: accent,
        px,
        around: (source, id) => otherBounds(source, new Set(id === null ? [] : [id])),
        onGuides: setGuides,
        onMarquee: setMarquee,
        onSelect,
        onDone: onToolDone,
    })

    function moveLayers(
        ids: string[],
        start: Point,
        clicked: Layer,
        touch: boolean,
        /** Shift is held: a click added to the selection and must not narrow it again. */
        adding = false
    ): Gesture {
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
                        const copies = copyLayers(
                            source.layers.filter(layer => moving.has(layer.id)),
                            () => ({})
                        )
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
                else if (touch && wasSelected && clicked.kind === 'path') onEditPoints(clicked.id)
                else if (ids.length > 1 && !adding) onSelect(picksOf(clicked))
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
                const keepRatio =
                    corner &&
                    (['text', 'image', 'vector', 'drawing'].includes(layer.kind) || event.shiftKey)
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

    /** The edge of the page under the pointer: any that is close, or every handle once picked. */
    function hitPage(point: Point, touch: boolean): ResizeHandle | null {
        if (selection.length > 0 || tool !== 'select' || editingId || (touch && !framing))
            return null
        const box = { x: 0, y: 0, ...doc.page, rotation: 0 }
        const hit = hitHandle(box, point, px(touch ? 24 : framing ? 9 : 5), EDGES)
        return hit?.mode === 'resize' ? hit.handle : null
    }

    function pullPage(handle: ResizeHandle): Gesture {
        const { page, layers } = history.read()
        const box = { x: 0, y: 0, width: page.width, height: page.height, rotation: 0 }
        const others = layers.filter(layer => !layer.hidden).map(layer => boundsOf([boxOf(layer)]))
        let next: Bounds = box
        setPagePicked(true)
        return {
            cursor: resizeCursor(handle, 0),
            move: (point, event) => {
                let to = point
                if (!event.shiftKey && !event.ctrlKey && !event.metaKey) {
                    const snap = snapBounds({ ...point, width: 0, height: 0 }, others, px(6))
                    to = { x: point.x + snap.dx, y: point.y + snap.dy }
                    setGuides({
                        vertical: /left|right/u.test(handle) ? snap.guides.vertical : [],
                        horizontal: /top|bottom/u.test(handle) ? snap.guides.horizontal : [],
                    })
                } else setGuides(NO_GUIDES)
                const { width, height } = resizePlacedBox(box, handle, to, {
                    keepRatio: event.shiftKey && handle.includes('-'),
                    minWidth: MIN_PAGE_SIZE,
                    minHeight: MIN_PAGE_SIZE,
                })
                const wide = Math.min(MAX_PAGE_SIZE, Math.round(width))
                const high = Math.min(MAX_PAGE_SIZE, Math.round(height))
                next = {
                    x: handle.includes('left') ? page.width - wide : 0,
                    y: handle.includes('top') ? page.height - high : 0,
                    width: wide,
                    height: high,
                }
                setFrame(next)
            },
            end: moved => {
                if (!moved) return
                // The page stays under the pointer: what was at its corner still is.
                if (next.width !== page.width || next.height !== page.height)
                    keep({
                        ...view,
                        x: view.x + next.x * view.scale,
                        y: view.y + next.y * view.scale,
                    })
                history.update(current => framePage(current, next))
            },
            cancel: () => undefined,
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

    function drawBox(kind: ShapeKind | 'blur', start: Point): Gesture {
        const before = history.read()
        const layer =
            kind === 'blur'
                ? createBlur(before.page)
                : createShape(kind, accent, {
                      strokeWidth: Math.max(2, Math.round(before.page.width / 160)),
                  })
        const open = isOpen(layer)
        const place = (box: LayerPatch) =>
            history.preview(() => ({
                ...before,
                layers: [...before.layers, { ...layer, ...box } as Layer],
            }))
        history.begin()
        return {
            cursor: 'crosshair',
            move: (point, event) => {
                if (open) return place(between(start, point, event.shiftKey))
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
                    const height = open ? 0 : size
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

    function drawStroke(kind: StrokeTool, start: Point, pressed: PointerEvent): Gesture {
        const before = history.read()
        const into = selection.length === 1 ? selection[0]! : null
        const fresh = layerId()
        const begin = (event: PointerEvent) => {
            const next = followHand({ tool: kind, ...strokeLook }, px(1))
            next.add(start, pressureOf(event))
            return next
        }
        let hand = begin(pressed)
        const show = () => {
            const drawn = drawOn(before, hand.read(), into, fresh)
            history.preview(() => drawn.document)
            return drawn.id
        }
        history.begin()
        show()
        return {
            cursor: 'crosshair',
            move: (point, event) => {
                if (event.shiftKey) {
                    hand = begin(event)
                    hand.add(point, pressureOf(event))
                } else {
                    // The browser gathers the moves of a fast hand into one.
                    const moves = event.nativeEvent.getCoalescedEvents?.() ?? []
                    for (const move of moves.length > 0 ? moves : [event])
                        hand.add(toPage(screenPoint(move)), pressureOf(move))
                }
                show()
            },
            end: () => {
                const id = show()
                history.commit()
                if (id !== null && id !== into) onSelect([id])
            },
            cancel: () => history.cancel(),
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
                onSelect(withGroups(history.read(), [...kept, ...inside]))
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

    /** Pans when it moves, and does what a press would when it does not. */
    const panOr = (screen: Point, press: Gesture | null): Gesture => ({
        ...pan(screen),
        end: moved => {
            if (!moved) press?.end(false)
        },
    })

    function pressed(event: PointerEvent, point: Point, screen: Point): Gesture | null {
        const touch = event.pointerType === 'touch'
        if (onPickColor && event.button === 0 && !panning) return takeColor(screen)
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
        if (isStrokeTool(tool)) return drawStroke(tool, point, event)
        if (tool === 'pen') return paths.draw(point, event)
        if (tool !== 'select') return layers.length < MAX_LAYERS ? drawBox(tool, point) : null
        if (pen.shaped !== null) {
            if (paths.find(point, touch)?.on === 'line') pointAdded.current = performance.now()
            const active = paths.shape(point, event)
            // On a touch screen, one finger beside the path moves the view.
            return touch && paths.find(point, true) === null ? panOr(screen, active) : active
        }
        const grabbed = hitSelection(point, touch)
        if (grabbed?.end !== undefined) return moveEndpoint(grabbed.layer, grabbed.end)
        if (grabbed?.hit)
            return grabbed.hit.mode === 'rotate'
                ? rotateLayer(grabbed.layer, grabbed.hit.handle, point)
                : resizeLayer(grabbed.layer, grabbed.hit.handle)
        const edge = hitPage(point, touch)
        if (edge) return pullPage(edge)
        setPagePicked(false)
        const several = severalPicked()
        const corner = several && hitHandle(several.box, point, px(touch ? 24 : 9), [])
        if (several && corner) return transformSeveral(several, corner, point)
        const layer = hitLayer(point)
        if (layer === null) return touch ? pan(screen) : selectArea(point, event.shiftKey)
        const picks = picksOf(layer, event.ctrlKey || event.metaKey)
        if (event.shiftKey) {
            const ids = selection.includes(layer.id)
                ? selection.filter(id => !picks.includes(id))
                : [...selection, ...picks]
            onSelect(ids)
            return ids.includes(layer.id) ? moveLayers(ids, point, layer, touch, true) : null
        }
        const kept = selection.includes(layer.id) && !event.ctrlKey && !event.metaKey
        const ids = kept ? [...selection] : picks
        const active = moveLayers(ids, point, layer, touch)
        if (!kept) onSelect(ids)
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
            else if (!selection.includes(under.id)) onSelect(picksOf(under))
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
        setAimed(null)
        const active = pressed(event, point, screen)
        gesture.current = active && {
            ...active,
            start: screen,
            moved: false,
            slop: event.pointerType === 'touch' ? 6 : 3,
        }
    }

    function hoverCursor(point: Point): string {
        if (onPickColor && !panning) return 'crosshair'
        if (panning || tool === 'hand') return 'grab'
        if (tool === 'text') return 'text'
        if (tool !== 'select') return 'crosshair'
        if (pen.shaped !== null) {
            const target = paths.find(point, false)
            return target?.on === 'line' ? 'copy' : target ? 'pointer' : 'default'
        }
        const grabbed = hitSelection(point, false)
        if (grabbed?.end !== undefined) return 'crosshair'
        if (grabbed?.hit)
            return grabbed.hit.mode === 'rotate'
                ? rotationCursor(grabbed.hit.handle, grabbed.layer.rotation)
                : resizeCursor(grabbed.hit.handle, grabbed.layer.rotation)
        const edge = hitPage(point, false)
        if (edge) return resizeCursor(edge, 0)
        const several = severalPicked()
        const corner = several && hitHandle(several.box, point, px(9), [])
        if (corner)
            return corner.mode === 'rotate'
                ? rotationCursor(corner.handle, 0)
                : resizeCursor(corner.handle, 0)
        return hitLayer(point) ? 'move' : 'default'
    }

    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const screen = screenPoint(event)
        const point = toPage(screen)
        if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, screen)
        if (tip.current) tip.current.style.opacity = '1'
        if (tip.current)
            tip.current.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`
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
            if (onPickColor) loupe.current?.show(canvas.current!, screen, colorAt(screen))
            const free = !panning && !onPickColor && event.pointerType !== 'touch'
            if (pointing) {
                const target = free && pen.shaped !== null ? paths.find(point, false) : null
                if (free && tool === 'pen') setAimed(paths.aim(point, event))
                else setAimed(target?.on === 'line' ? { at: target.at, closes: false } : null)
            } else if (aimed !== null) setAimed(null)
            const under =
                tool === 'select' && !pointing && !panning && !onPickColor ? hitLayer(point) : null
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
        if (onPickColor) return
        if (pen.shaped !== null) {
            const at = toPage(screenPoint(event))
            const target = paths.find(at, false)
            if (target === null) pen.leave()
            // The first press of the two may just have added it.
            else if (target.on === 'point' && performance.now() - pointAdded.current > 600)
                pen.join([target.index], !isSmooth(pen.shaped.points[target.index]!))
            return
        }
        const inside = hitLayer(toPage(screenPoint(event)))
        // Each double click goes one group deeper, then inside the object.
        if (inside && wholeGroup(history.read(), selection))
            return onSelect(pickInside(history.read(), selection, inside.id))
        const layer = hitLayer(toPage(screenPoint(event))) ?? basePhoto(history.read())
        if (layer?.kind === 'text') onEditText(layer.id)
        else if (layer?.kind === 'image') onCrop(layer.id)
        else if (layer?.kind === 'path') onEditPoints(layer.id)
    }

    const editing = doc.layers.find(
        (layer): layer is TextLayer => layer.id === editingId && layer.kind === 'text'
    )
    const toScreen = (point: Point): Point => ({
        x: view.x + point.x * view.scale,
        y: view.y + point.y * view.scale,
    })
    const onScreen = (point: Point) => {
        const { x, y } = toScreen(point)
        return `${x},${y}`
    }
    const outline = (layer: Layer) => boxCorners(boxOf(layer)).map(onScreen).join(' ')
    // While drawing, a frame around the drawing would only be in the way.
    const selected =
        drawing || pointing
            ? []
            : doc.layers.filter(layer => selection.includes(layer.id) && !layer.hidden)
    const single = selected.length === 1 ? selected[0]! : null
    const hovered =
        gesture.current === null && !selection.includes(hoverId ?? '')
            ? doc.layers.find(layer => layer.id === hoverId)
            : undefined
    const several = severalPicked()
    const page = frame ?? { x: 0, y: 0, width: doc.page.width, height: doc.page.height }
    const pageCorners = boxCorners({ ...page, rotation: 0 })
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
            onPointerLeave={() => {
                setHoverId(null)
                setAimed(null)
                if (gesture.current === null) setGuides(NO_GUIDES)
                loupe.current?.hide()
                if (tip.current) tip.current.style.opacity = '0'
            }}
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
                            strokeWidth={editing || several ? 1 : 1.5}
                            strokeOpacity={several ? 0.55 : 1}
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
                {several && !marquee ? (
                    <>
                        <polygon
                            points={boxCorners(several.box).map(onScreen).join(' ')}
                            className="fill-none stroke-primary"
                            strokeWidth={1.5}
                        />
                        {boxCorners(several.box).map((corner, index) => (
                            <rect
                                key={index}
                                x={view.x + corner.x * view.scale - 4}
                                y={view.y + corner.y * view.scale - 4}
                                width={8}
                                height={8}
                                rx={1.5}
                                className="fill-white stroke-primary dark:stroke-[#2457d6]"
                                strokeWidth={1.5}
                            />
                        ))}
                    </>
                ) : null}
                {framing || frame ? (
                    <>
                        <polygon
                            points={pageCorners.map(onScreen).join(' ')}
                            className="fill-none stroke-primary"
                            strokeWidth={1.5}
                        />
                        {pageCorners.map((corner, index) => (
                            <rect
                                key={index}
                                x={view.x + corner.x * view.scale - 4}
                                y={view.y + corner.y * view.scale - 4}
                                width={8}
                                height={8}
                                rx={1.5}
                                className="fill-white stroke-primary dark:stroke-[#2457d6]"
                                strokeWidth={1.5}
                            />
                        ))}
                    </>
                ) : null}
                {pen.shaped ? (
                    <PathOverlay
                        layer={pen.shaped}
                        picked={pen.picked}
                        toScreen={toScreen}
                        ghost={gesture.current === null ? (aimed?.at ?? null) : null}
                    />
                ) : pen.draft && tool === 'pen' ? (
                    <PathOverlay
                        layer={pen.draft}
                        picked={[pen.draft.points.length - 1]}
                        toScreen={toScreen}
                        next={aimed?.at ?? null}
                        closes={aimed?.closes ?? false}
                    />
                ) : null}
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
            {selection.length === 0 && !editing ? (
                <button
                    type="button"
                    aria-pressed={framing}
                    aria-label={`${m.image_page_resize_label()}, ${page.width} × ${page.height}`}
                    data-image-action="page"
                    className="absolute h-6 rounded-sm px-1 text-xs text-muted-foreground tabular-nums outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-primary"
                    style={{
                        left: Math.max(4, view.x + page.x * view.scale - 4),
                        top: Math.max(4, view.y + page.y * view.scale - 28),
                    }}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={pickPage}>
                    {page.width} × {page.height}
                </button>
            ) : null}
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
            {drawing && !panning && !onPickColor ? (
                <div
                    ref={tip}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 rounded-full border border-white opacity-0 mix-blend-difference pointer-coarse:hidden"
                    style={{
                        width: strokeLook.size * view.scale,
                        height: strokeLook.size * view.scale,
                    }}
                />
            ) : null}
            {onPickColor ? <Loupe ref={loupe} /> : null}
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
