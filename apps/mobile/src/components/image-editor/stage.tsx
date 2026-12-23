// cspell:ignore XYWH
import {
    basePhoto,
    boundsOf,
    boxCenter,
    boxContains,
    fromLocal,
    hitHandle,
    isOpenShape,
    NO_GUIDES,
    normalizeDegrees,
    patchLayers,
    pointerAngleDeg,
    resizePlacedBox,
    rotatePlacedBox,
    scaledType,
    scaleLayer,
    snapBounds,
    snapRotationDegrees,
    type Bounds,
    type Guides,
    type ImageDocument,
    type Layer,
    type PlacedBox,
    type Point,
    type ResizeHandle,
    type ShapeLayer,
    type Size,
} from '@postdot/image-model'
import { Canvas, createPicture, Picture, Skia } from '@shopify/react-native-skia'
import * as Haptics from 'expo-haptics'
import { useMemo, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'

import type { EditorHistory } from './history'
import type { EditorImages } from './images'
import { boxOf, fitText } from './measure'
import { paintGuides, paintSelection, turnHandle } from './overlay'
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
    if (layer.kind === 'image') return []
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
    selectedId,
    writing,
    accent,
    onSelect,
    onOpen,
}: {
    readonly size: Size
    readonly view: View
    readonly onView: (view: View) => void
    readonly history: EditorHistory
    readonly images: EditorImages
    /** Changes when pixels or faces arrive and the page must be drawn again. */
    readonly version: number
    readonly selectedId: string | null
    /** The selected text is being typed: it is read, not held. */
    readonly writing: boolean
    readonly accent: string
    readonly onSelect: (id: string | null) => void
    /** A second tap on what is selected. */
    readonly onOpen: (layer: Layer) => void
}) {
    const { document } = history
    const [guides, setGuides] = useState<Guides>(NO_GUIDES)
    const guided = useRef(false)
    const selected = document.layers.find(layer => layer.id === selectedId && !layer.hidden) ?? null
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
                    if (selected !== null) {
                        paintSelection(canvas, boxOf(selected), view, accent, {
                            handles: !selected.locked && !writing,
                            edges: edgesOf(selected),
                            ends: isOpen(selected) ? endsOf(selected) : null,
                        })
                    }
                },
                Skia.XYWHRect(0, 0, size.width, size.height)
            ),
        // `version` stands for the pixels and the faces, which are read and not passed.
        [document, view, images, version, guides, selected, writing, accent, size]
    )

    function showGuides(next: Guides) {
        const some = next.vertical.length + next.horizontal.length > 0
        if (some && !guided.current) tick()
        guided.current = some
        setGuides(next)
    }

    const stop = (commit: boolean) => {
        showGuides(NO_GUIDES)
        if (commit) history.commit()
        else history.cancel()
    }

    const change = (move: (to: Point) => void): Drag => {
        history.begin()
        return { move, end: () => stop(true), cancel: () => stop(false) }
    }

    const othersOf = (source: ImageDocument, id: string): Bounds[] => [
        { x: 0, y: 0, width: source.page.width, height: source.page.height },
        ...source.layers
            .filter(layer => layer.id !== id && !layer.hidden && layer !== basePhoto(source))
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
        const others = othersOf(history.read(), layer.id)
        const keepRatio = corner && (layer.kind === 'text' || layer.kind === 'image')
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
        const bounds = boundsOf([boxOf(layer)])
        const others = othersOf(source, layer.id)
        let begun = false
        return {
            move: to => {
                if (!begun) {
                    begun = true
                    history.begin()
                    onSelect(layer.id)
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
                    patchLayers(source, [layer.id], () => ({
                        x: layer.x + dx + snap.dx,
                        y: layer.y + dy + snap.dy,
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

    function drag(at: Point): Drag {
        const point = toPage(view, at)
        if (selected !== null && !selected.locked) {
            if (isOpen(selected)) {
                const end = endsOf(selected).findIndex(
                    ({ x, y }) => Math.hypot(x - point.x, y - point.y) <= px(26)
                )
                if (end >= 0) return pulling(selected, end as 0 | 1)
            } else {
                const box = boxOf(selected)
                const handle = turnHandle(box, view)
                if (Math.hypot(handle.x - at.x, handle.y - at.y) <= 24)
                    return turning(selected, point)
                const hit = hitHandle(box, point, px(24), edgesOf(selected))
                if (hit?.mode === 'resize') return stretching(selected, hit.handle)
            }
            if (boxContains(boxOf(selected), point, px(isOpen(selected) ? 14 : 0))) {
                return moving(selected, point, true)
            }
        }
        const under = [...history.read().layers].reverse().find(layer => {
            if (layer.hidden || layer.locked) return false
            const slack = isOpen(layer) ? Math.max(layer.strokeWidth / 2, px(14)) : 0
            return boxContains(boxOf(layer), point, slack)
        })
        if (under !== undefined) return moving(under, point, false)
        return {
            move: to => onView({ ...view, x: view.x + to.x - at.x, y: view.y + to.y - at.y }),
            end: moved => {
                if (!moved) onSelect(null)
            },
            cancel: () => undefined,
        }
    }

    function pinch(center: Point, fingers: readonly [Point, Point]): Pinch {
        const layer = selected
        // Fingers rarely both fit on a small object: one of them, or their middle, is enough.
        const near =
            layer !== null &&
            !layer.locked &&
            [center, ...fingers].some(finger =>
                boxContains(boxOf(layer), toPage(view, finger), px(24))
            )
        if (!near) {
            return {
                move: to => onView(pinchView(view, center, to.center, to.factor)),
                end: () => undefined,
            }
        }
        const box = boxOf(layer)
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
                const scaled = scaleLayer({ ...layer, rotation }, factor, box.height, target)
                history.preview(current =>
                    patchLayers(current, [layer.id], () =>
                        scaled.kind === 'text' ? fitText(scaled) : scaled
                    )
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
