// cspell:ignore XYWH
import {
    boundsOf,
    hitHandle,
    resizeFrame,
    slide,
    zoomPicture,
    type CropState,
    type ImageDocument,
    type ImageLayer,
    type Point,
    type Size,
} from '@postdot/image-model'
import { Canvas, createPicture, Picture, Skia } from '@shopify/react-native-skia'
import { useMemo, useState } from 'react'
import { StyleSheet } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'

import type { useHistory } from './history'
import type { EditorImages } from './images'
import { paintFrame } from './overlay'
import { paintCrop } from './paint'
import { useTouches, type Drag, type Pinch } from './touches'
import { CROP_SIDE, fitView, toPage, type View } from './view'

export type CropHistory = ReturnType<typeof useHistory<CropState>>

const EDGES = ['top', 'right', 'bottom', 'left'] as const

/** What the crop shows whole: the frame, with a little of the picture around it. */
export function viewOfCrop(stage: Size, state: CropState): View {
    return fitView(stage, boundsOf([state.box]), CROP_SIDE)
}

/** One finger slides the picture or pulls the frame, two enlarge the picture under it. */
export function CropStage({
    size,
    view,
    document,
    layer,
    natural,
    history,
    images,
    onSettle,
}: {
    readonly size: Size
    readonly view: View
    readonly document: ImageDocument
    readonly layer: ImageLayer
    readonly natural: Size
    readonly history: CropHistory
    readonly images: EditorImages
    /** The fingers left: the frame can be shown whole again. */
    readonly onSettle: () => void
}) {
    const state = history.document
    const [active, setActive] = useState(false)
    const picture = useMemo(
        () =>
            createPicture(
                canvas => {
                    canvas.save()
                    canvas.translate(view.x, view.y)
                    canvas.scale(view.scale, view.scale)
                    paintCrop(canvas, document, layer, state, images.get)
                    canvas.restore()
                    paintFrame(canvas, state, natural, view, active)
                },
                Skia.XYWHRect(0, 0, size.width, size.height)
            ),
        [view, document, layer, state, images, natural, active, size]
    )

    function finish(commit: boolean) {
        setActive(false)
        if (commit) history.commit()
        else history.cancel()
        onSettle()
    }

    function drag(at: Point): Drag {
        const from = toPage(view, at)
        const hit = hitHandle(state.box, from, 30 / view.scale, EDGES)
        history.begin()
        setActive(true)
        const origin = history.read()
        const done = { end: () => finish(true), cancel: () => finish(false) }
        if (hit?.mode === 'resize') {
            return {
                ...done,
                move: to =>
                    history.preview(() =>
                        resizeFrame(
                            origin,
                            natural,
                            hit.handle,
                            toPage(view, to),
                            origin.ratio !== null
                        )
                    ),
            }
        }
        return {
            ...done,
            move: to => {
                const point = toPage(view, to)
                history.preview(() => slide(origin, natural, point.x - from.x, point.y - from.y))
            },
        }
    }

    function pinch(center: Point): Pinch {
        history.begin()
        setActive(true)
        const origin = history.read()
        const from = toPage(view, center)
        return {
            move: to => {
                const now = toPage(view, to.center)
                history.preview(() =>
                    zoomPicture(
                        slide(origin, natural, now.x - from.x, now.y - from.y),
                        natural,
                        to.factor
                    )
                )
            },
            end: () => finish(true),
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
