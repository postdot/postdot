// cspell:ignore XYWH
import {
    basePhoto,
    boundsOf,
    boxCenter,
    boxContains,
    drawOn,
    FINGER,
    followHand,
    fromLocal,
    hitHandle,
    isOpenShape,
    layerId,
    layersBounds,
    NO_GUIDES,
    onDrawing,
    onPath,
    normalizeDegrees,
    patchLayers,
    pathGestures,
    pointerAngleDeg,
    resizePlacedBox,
    rotatePlacedBox,
    scaledType,
    scaleLayers,
    snapBounds,
    snapRotationDegrees,
    turnLayers,
    type Bounds,
    type Guides,
    type ImageDocument,
    type Layer,
    type PathLayer,
    type Pen,
    type PlacedBox,
    type Point,
    type ResizeHandle,
    type ShapeLayer,
    type Size,
    type Stroke,
} from '@postdot/image-model'
import { Canvas, createPicture, Picture, Skia } from '@shopify/react-native-skia'
import * as Haptics from 'expo-haptics'
import { useMemo, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'

import type { EditorHistory } from './history'
import type { EditorImages } from './images'
import { boxOf, fitText, layerHeight } from './measure'
import { paintGuides, paintMarquee, paintPoints, paintSelection, turnHandle } from './overlay'
import { paintDocument, paintTransparency } from './paint'
import { useTouches, type Drag, type Pinch } from './touches'
import { pinchView, toPage, type View } from './view'

/** Within this many degrees of a quarter turn, a box settles on it. */
const SETTLE_DEG = 4

const isOpen = (layer: Layer): layer is ShapeLayer =>
    layer.kind === 'shape' && isOpenShape(layer.shape)

/** Text only stretches sideways and images keep their proportions. */
function edgesOf(layer: Layer): ResizeHandle[] {
    if (layer.kind === 'text') return ['left', 'right']
    if (layer.kind === 'image' || layer.kind === 'vector' || layer.kind === 'drawing') return []
    return ['top', 'right', 'bottom', 'left']
}

function endsOf(layer: ShapeLayer): [Point, Point] {
    const box = boxOf(layer)
    return [
        fromLocal(box, { x: 0, y: box.height / 2 }),
        fromLocal(box, { x: box.width, y: box.height / 2 }),
    ]
}

function settled(degrees: number): number {
    const quarter = snapRotationDegrees(degrees, 90)
    return Math.abs(normalizeDegrees(degrees - quarter)) < SETTLE_DEG
        ? quarter
        : normalizeDegrees(degrees)
}

const tick = () => void Haptics.selectionAsync().catch(() => undefined)

/** The page, under the fingers: tap to select, drag to move, pinch to size and turn. */
export function Stage({
    size,
    view,
    onView,
    history,
    images,
    version,
    picked,
    writing,
    accent,
    stroke,
    pen,
    penWork,
    onDrawn,
    onPathClosed,
    onMoved,
    onSelect,
    picksOf,
    onOpen,
}: {
    readonly size: Size
    readonly view: View
    readonly onView: (view: View) => void
    readonly history: EditorHistory
    readonly images: EditorImages
    /** Changes when pixels or faces arrive and the page must be drawn again. */
    readonly version: number
    /** What is held: one object, or a group. */
    readonly picked: readonly string[]
    /** The selected text is being typed: it is read, not held. */
    readonly writing: boolean
    readonly accent: string
    /** What the finger draws, or null when it holds things. */
    readonly stroke: Omit<Stroke, 'points'> | null
    readonly pen: Pen
    /** Whether the finger draws a path, moves the points of one, or neither. */
    readonly penWork:
        | { readonly kind: 'draw'; readonly color: string; readonly size: number }
        | {
              readonly kind: 'shape'
              /** Each press picks one more point, and a pull beside them picks an area. */
              readonly several: boolean
              /** A handle is pulled without the one that faces it. */
              readonly apart: boolean
          }
        | null
    /** Each time a stroke ends, or a point is placed, with what it is in. */
    readonly onDrawn: (id: string) => void
    readonly onPathClosed: () => void
    /** Something was moved, resized or turned by hand. */
    readonly onMoved: () => void
    readonly onSelect: (id: string | null) => void
    /** What a tap on an object holds: itself, or its group. */
    readonly picksOf: (id: string) => readonly string[]
    /** A second tap on what is selected. */
    readonly onOpen: (layer: Layer) => void
}) {
    const { document } = history
    const [guides, setGuides] = useState<Guides>(NO_GUIDES)
    const [marquee, setMarquee] = useState<Bounds | null>(null)
    const guided = useRef(false)
    const held =
        stroke === null && penWork === null
            ? document.layers.filter(layer => picked.includes(layer.id) && !layer.hidden)
            : []
    const selected = held.length === 1 ? held[0]! : null
    // Before the first point, an open path that is picked shows the ends it can go on from.
    const open = document.layers.find(
        (layer): layer is PathLayer =>
            layer.kind === 'path' && picked.length === 1 && layer.id === picked[0] && !layer.closed
    )
    const pointed =
        penWork === null
            ? null
            : penWork.kind === 'shape'
              ? pen.shaped
              : (pen.draft ?? open ?? null)
    const pickedPoints =
        penWork?.kind === 'shape' ? pen.picked : pen.draft ? [pen.draft.points.length - 1] : []
    const several =
        held.length > 1
            ? {
                  layers: held,
                  box: { ...layersBounds(held, layerHeight), rotation: 0 },
                  locked: held.some(layer => layer.locked),
              }
            : null
    const px = (value: number) => value / view.scale

    const picture = useMemo(
        () =>
            createPicture(
                canvas => {
                    canvas.save()
                    canvas.translate(view.x, view.y)
                    canvas.scale(view.scale, view.scale)
                    const { color } = document.page
                    if (color === null || color.length > 7) {
                        paintTransparency(canvas, document.page, view.scale)
                    }
                    paintDocument(canvas, document, images.get)
                    canvas.restore()
                    paintGuides(canvas, guides, document.page, view)
                    if (marquee !== null) paintMarquee(canvas, marquee, view, accent)
                    if (pointed !== null) {
                        paintPoints(canvas, pointed, pickedPoints, view, accent)
                    } else if (selected !== null) {
                        paintSelection(canvas, boxOf(selected), view, accent, {
                            handles: !selected.locked && !writing,
                            edges: edgesOf(selected),
                            ends: isOpen(selected) ? endsOf(selected) : null,
                        })
                    } else if (several !== null) {
                        paintSelection(canvas, several.box, view, accent, {
                            handles: !several.locked,
                            edges: [],
                            ends: null,
                        })
                    }
                },
                Skia.XYWHRect(0, 0, size.width, size.height)
            ),
        // `version` stands for the pixels and the faces, which are read and not passed.
        [
            document,
            view,
            images,
            version,
            guides,
            marquee,
            picked.join(),
            stroke === null,
            pointed,
            pickedPoints.join(),
            writing,
            accent,
            size,
        ]
    )

    function showGuides(next: Guides) {
        const some = next.vertical.length + next.horizontal.length > 0
        if (some && !guided.current) tick()
        guided.current = some
        setGuides(next)
    }

    const stop = (commit: boolean) => {
        showGuides(NO_GUIDES)
        if (!commit) return history.cancel()
        history.commit()
        onMoved()
    }

    const change = (move: (to: Point) => void): Drag => {
        history.begin()
        return { move, end: () => stop(true), cancel: () => stop(false) }
    }

    /** Puts these layers in the place of the same ones in the document. */
    const showLayers = (next: readonly Layer[]) => {
        const byId = new Map(next.map(layer => [layer.id, layer]))
        history.preview(current => ({
            ...current,
            layers: current.layers.map(layer => byId.get(layer.id) ?? layer),
        }))
    }

    function turningAll({ layers, box }: NonNullable<typeof several>, from: Point): Drag {
        const center = boxCenter(box)
        const angle = pointerAngleDeg(center, from)
        let last = 0
        return change(to => {
            const next = settled(pointerAngleDeg(center, toPage(view, to)) - angle)
            if (next !== last && next % 90 === 0) tick()
            last = next
            showLayers(turnLayers(layers, next, center, layerHeight))
        })
    }

    function stretchingAll(
        { layers, box }: NonNullable<typeof several>,
        handle: ResizeHandle
    ): Drag {
        const fixed = {
            x: handle.includes('left') ? box.x + box.width : box.x,
            y: handle.includes('top') ? box.y + box.height : box.y,
        }
        return change(to => {
            const next = resizePlacedBox(box, handle, toPage(view, to), {
                keepRatio: true,
                minWidth: 8,
                minHeight: 8,
            })
            showLayers(scaleLayers(layers, next.width / box.width, fixed, layerHeight))
        })
    }

    const othersOf = (source: ImageDocument, ids: readonly string[]): Bounds[] => [
        { x: 0, y: 0, width: source.page.width, height: source.page.height },
        ...source.layers
            .filter(
                layer => !ids.includes(layer.id) && !layer.hidden && layer !== basePhoto(source)
            )
            .map(layer => boundsOf([boxOf(layer)])),
    ]

    const place = (id: string, box: PlacedBox) =>
        history.preview(current =>
            patchLayers(current, [id], ({ kind }) => ({
                x: box.x,
                y: box.y,
                rotation: box.rotation,
                width: box.width,
                ...(kind === 'text' ? {} : { height: box.height }),
            }))
        )

    function turning(layer: Layer, from: Point): Drag {
        const start = boxOf(layer)
        const center = boxCenter(start)
        const angle = pointerAngleDeg(center, from)
        let last = start.rotation
        return change(to => {
            const next = settled(start.rotation + pointerAngleDeg(center, toPage(view, to)) - angle)
            if (next !== last && next % 90 === 0) tick()
            last = next
            place(layer.id, rotatePlacedBox(start, next))
        })
    }

    function stretching(layer: Layer, handle: ResizeHandle): Drag {
        const start = boxOf(layer)
        const corner = handle.includes('-')
        const others = othersOf(history.read(), [layer.id])
        const keepRatio = corner && ['text', 'image', 'vector', 'drawing'].includes(layer.kind)
        return change(to => {
            let point = toPage(view, to)
            if (layer.rotation === 0 && !keepRatio) {
                const snap = snapBounds({ ...point, width: 0, height: 0 }, others, px(6))
                point = { x: point.x + snap.dx, y: point.y + snap.dy }
                showGuides({
                    vertical: /left|right/u.test(handle) ? snap.guides.vertical : [],
                    horizontal: /top|bottom/u.test(handle) ? snap.guides.horizontal : [],
                })
            }
            const box = resizePlacedBox(start, handle, point, {
                keepRatio,
                minWidth: layer.kind === 'text' && !corner ? layer.fontSize * 0.5 : 4,
                minHeight: 4,
            })
            history.preview(current =>
                patchLayers(current, [layer.id], () => {
                    const placed = { x: box.x, y: box.y, width: box.width }
                    if (layer.kind !== 'text') return { ...placed, height: box.height }
                    return corner
                        ? { ...placed, ...scaledType(layer, box.width / start.width) }
                        : { ...placed, autoWidth: false }
                })
            )
        })
    }

    function pulling(layer: ShapeLayer, end: 0 | 1): Drag {
        const fixed = endsOf(layer)[end === 0 ? 1 : 0]
        return change(to => {
            const pulled = toPage(view, to)
            const [a, b] = end === 0 ? [pulled, fixed] : [fixed, pulled]
            const rotation = settled(pointerAngleDeg(a, b))
            history.preview(current =>
                patchLayers(current, [layer.id], () => ({
                    ...a,
                    height: 0,
                    rotation,
                    width: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
                }))
            )
        })
    }

    function moving(layer: Layer, from: Point, wasSelected: boolean): Drag {
        const source = history.read()
        const ids = wasSelected ? picked : picksOf(layer.id)
        const taken = source.layers.filter(item => ids.includes(item.id))
        const bounds = layersBounds(taken, layerHeight)
        const others = othersOf(source, ids)
        let begun = false
        return {
            move: to => {
                if (!begun) {
                    begun = true
                    history.begin()
                    if (!wasSelected) onSelect(layer.id)
                }
                const point = toPage(view, to)
                const dx = Math.round(point.x - from.x)
                const dy = Math.round(point.y - from.y)
                const snap = snapBounds(
                    { ...bounds, x: bounds.x + dx, y: bounds.y + dy },
                    others,
                    px(6)
                )
                showGuides(snap.guides)
                history.preview(() =>
                    patchLayers(source, ids, now => ({
                        x: now.x + dx + snap.dx,
                        y: now.y + dy + snap.dy,
                    }))
                )
            },
            end: moved => {
                if (moved) stop(true)
                else if (wasSelected) onOpen(layer)
                else {
                    tick()
                    onSelect(layer.id)
                }
            },
            cancel: () => begun && stop(false),
        }
    }

    function drawing(look: Omit<Stroke, 'points'>, from: Point): Drag {
        const before = history.read()
        const into = picked.length === 1 ? picked[0]! : null
        const fresh = layerId()
        const hand = followHand(look, px(1))
        const show = () => {
            const drawn = drawOn(before, hand.read(), into, fresh)
            history.preview(() => drawn.document)
            return drawn.id
        }
        hand.add(from, null)
        history.begin()
        show()
        return {
            move: to => {
                hand.add(toPage(view, to), null)
                show()
            },
            end: () => {
                const id = show()
                stop(true)
                if (id !== null) onDrawn(id)
            },
            // A second finger came to move the page: the first was not drawing.
            cancel: () => stop(false),
        }
    }

    /** One finger beside everything moves the page. */
    const panning = (at: Point, onTap: () => void): Drag => ({
        move: to => onView({ ...view, x: view.x + to.x - at.x, y: view.y + to.y - at.y }),
        end: moved => {
            if (!moved) onTap()
        },
        cancel: () => undefined,
    })

    function pointing(work: NonNullable<typeof penWork>, at: Point): Drag {
        const point = toPage(view, at)
        let id = pen.draft?.id ?? null
        const paths = pathGestures({
            history,
            pen,
            selection: picked,
            ...(work.kind === 'draw'
                ? { stroke: work.color, strokeWidth: work.size }
                : { stroke: accent }),
            px,
            around: (source, own) => othersOf(source, own === null ? [] : [own]),
            onGuides: showGuides,
            onMarquee: setMarquee,
            onSelect: ids => (id = ids[0] ?? null),
            onDone: onPathClosed,
        })
        const gathers = work.kind === 'shape' && work.several
        const target = work.kind === 'shape' ? paths.find(point, true) : null
        if (work.kind === 'shape' && !gathers && target === null)
            return panning(at, () => paths.shape(point, FINGER)?.end(false))
        const act =
            work.kind === 'draw'
                ? paths.draw(point, FINGER)
                : gathers
                  ? paths.gather(point, FINGER)
                  : paths.shape(point, FINGER)
        if (act === null) return panning(at, () => undefined)
        if (!gathers || target !== null) tick()
        // The key a mouse is helped by does here what the choice in the tray says.
        const hand =
            work.kind === 'shape' && work.apart && target?.on === 'handle'
                ? { ...FINGER, altKey: true }
                : FINGER
        return {
            move: to => act.move(toPage(view, to), hand),
            end: moved => {
                showGuides(NO_GUIDES)
                setMarquee(null)
                if (work.kind === 'draw' && id !== null) onDrawn(id)
                act.end(moved)
            },
            cancel: () => {
                showGuides(NO_GUIDES)
                setMarquee(null)
                act.cancel()
            },
        }
    }

    function drag(at: Point): Drag {
        const point = toPage(view, at)
        if (penWork !== null) return pointing(penWork, at)
        if (stroke !== null) return drawing(stroke, point)
        if (selected !== null && !selected.locked) {
            // The handles of a small object leave little room beside them: held without being
            // pulled, one is a tap on the object like any other.
            const orTap = (pull: Drag): Drag => ({
                ...pull,
                end: moved => {
                    if (moved) return pull.end(true)
                    pull.cancel()
                    if (boxContains(boxOf(selected), point, px(14))) onOpen(selected)
                },
            })
            if (isOpen(selected)) {
                const end = endsOf(selected).findIndex(
                    ({ x, y }) => Math.hypot(x - point.x, y - point.y) <= px(26)
                )
                if (end >= 0) return orTap(pulling(selected, end as 0 | 1))
            } else {
                const box = boxOf(selected)
                const handle = turnHandle(box, view)
                if (Math.hypot(handle.x - at.x, handle.y - at.y) <= 24)
                    return turning(selected, point)
                const hit = hitHandle(box, point, px(24), edgesOf(selected))
                if (hit?.mode === 'resize') return orTap(stretching(selected, hit.handle))
            }
            if (boxContains(boxOf(selected), point, px(isOpen(selected) ? 14 : 0))) {
                return moving(selected, point, true)
            }
        }
        const under = [...history.read().layers].reverse().find(layer => {
            if (layer.hidden || layer.locked) return false
            // Between its strokes, a drawing lets through to what is under it.
            if (layer.kind === 'drawing') return onDrawing(layer, point, px(14))
            if (layer.kind === 'path') return onPath(layer, point, px(14))
            const slack = isOpen(layer) ? Math.max(layer.strokeWidth / 2, px(14)) : 0
            return boxContains(boxOf(layer), point, slack)
        })
        if (several !== null && !several.locked) {
            const handle = turnHandle(several.box, view)
            if (Math.hypot(handle.x - at.x, handle.y - at.y) <= 24)
                return turningAll(several, point)
            const hit = hitHandle(several.box, point, px(24), [])
            if (hit?.mode === 'resize') return stretchingAll(several, hit.handle)
            // Between its members too, a group is held.
            if (under === undefined && boxContains(several.box, point, 0))
                return moving(several.layers[0]!, point, true)
        }
        if (under !== undefined) return moving(under, point, picked.includes(under.id))
        return panning(at, () => onSelect(null))
    }

    function pinch(center: Point, fingers: readonly [Point, Point]): Pinch {
        const layers = selected === null ? (several?.layers ?? []) : [selected]
        const box = several?.box ?? (selected && boxOf(selected))
        // Fingers rarely both fit on a small object: one of them, or their middle, is enough.
        const near =
            box !== null &&
            !layers.some(layer => layer.locked) &&
            [center, ...fingers].some(finger => boxContains(box, toPage(view, finger), px(24)))
        if (!near) {
            return {
                move: to => onView(pinchView(view, center, to.center, to.factor)),
                end: () => undefined,
            }
        }
        const middle = boxCenter(box)
        const held = toPage(view, center)
        history.begin()
        return {
            move: to => {
                const now = toPage(view, to.center)
                const rotation = settled(box.rotation + to.degrees)
                const angle = ((rotation - box.rotation) * Math.PI) / 180
                const away = {
                    x: (middle.x - held.x) * to.factor,
                    y: (middle.y - held.y) * to.factor,
                }
                const target = {
                    x: now.x + away.x * Math.cos(angle) - away.y * Math.sin(angle),
                    y: now.y + away.x * Math.sin(angle) + away.y * Math.cos(angle),
                }
                const factor = Math.max(to.factor, 8 / Math.max(box.width, box.height))
                const turned = turnLayers(layers, rotation - box.rotation, middle, layerHeight)
                const sized = scaleLayers(turned, factor, middle, layerHeight)
                showLayers(
                    sized.map(layer => {
                        const moved = {
                            ...layer,
                            x: layer.x + target.x - middle.x,
                            y: layer.y + target.y - middle.y,
                        }
                        return moved.kind === 'text' ? fitText(moved) : moved
                    })
                )
            },
            end: () => stop(true),
        }
    }

    const gesture = useTouches({ drag, pinch })
    return (
        <GestureDetector gesture={gesture}>
            <Canvas style={StyleSheet.absoluteFill}>
                <Picture picture={picture} />
            </Canvas>
        </GestureDetector>
    )
}
