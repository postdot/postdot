import { Button } from '@postdot/ui/components/button'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { MediaReference } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import { CropCanvas } from './canvas/crop-canvas'
import type { ImageCanvasHandle } from './canvas/image-canvas'
import type { LayerImages } from './canvas/layer-images'
import { useCanvasView } from './canvas/use-canvas-view'
import { EditorHeader, UndoButtons } from './editor-header'
import { openCrop, pictureCorners, slide, splitAngle, type CropState } from './model/crop'
import type { Bounds } from './model/geometry'
import { basePhoto, type ImageDocument, type ImageLayer, type Size } from './model/image-document'
import { useHistory } from './model/use-history'
import { CropPanel } from './panels/crop-panel'
import { CropToolbar } from './panels/toolbar'
import { useEditorKeys } from './use-editor-keys'

function boundsOfPicture(state: CropState, natural: Size): Bounds {
    const corners = pictureCorners(state, natural)
    const xs = corners.map(corner => corner.x)
    const ys = corners.map(corner => corner.y)
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** The same editor, turned to one image: its own undo stack, applied in one step. */
export function CropWorkspace({
    asset,
    document,
    layer,
    natural,
    images,
    enabled,
    layers,
    onClose,
    onApply,
    onCancel,
}: {
    readonly asset: MediaReference | null
    readonly document: ImageDocument
    readonly layer: ImageLayer
    readonly natural: Size
    readonly images: LayerImages
    readonly enabled: boolean
    readonly layers: ReactNode
    readonly onClose: () => void
    readonly onApply: (state: CropState) => void
    readonly onCancel: () => void
}) {
    const [initial] = useState(() =>
        openCrop(
            layer,
            layer.crop,
            natural,
            // The page may cut the photo it holds: the crop starts from what shows.
            basePhoto(document)?.id === layer.id
                ? {
                      x: 0,
                      y: 0,
                      width: document.page.width,
                      height: document.page.height,
                      rotation: 0,
                  }
                : undefined
        )
    )
    const history = useHistory(initial)
    const state = history.document
    const canvas = useRef<ImageCanvasHandle>(null)
    const { quarter } = splitAngle(state.frame.angle)
    const [subject, setSubject] = useState(() => boundsOfPicture(initial, natural))
    // The view follows a quarter turn, not every drag: the page must not slip underneath.
    const turned = useRef(quarter)
    useEffect(() => {
        if (turned.current === quarter) return
        turned.current = quarter
        setSubject(boundsOfPicture(history.read(), natural))
    }, [quarter, history, natural])
    const canvasView = useCanvasView(subject)
    useEffect(() => canvas.current?.focus(), [])
    const apply = () => (history.dirty ? onApply(history.read()) : onCancel())

    useEditorKeys({
        enabled,
        escape: () => {
            if (!canvas.current?.cancelGesture()) onCancel()
        },
        shortcut: event => {
            const key = event.key.toLowerCase()
            if (event.ctrlKey || event.metaKey) {
                if (key === 'z') (event.shiftKey ? history.redo : history.undo)()
                else if (key === 'y') history.redo()
                else return false
                return true
            }
            const by = event.shiftKey ? 10 : 1
            const dx = event.key === 'ArrowLeft' ? -by : event.key === 'ArrowRight' ? by : 0
            const dy = event.key === 'ArrowUp' ? -by : event.key === 'ArrowDown' ? by : 0
            if (dx !== 0 || dy !== 0)
                history.update(current => slide(current, natural, dx, dy), 'slide')
            else if (event.key === 'Enter') apply()
            // Nothing else acts here, least of all the shortcuts of Studio behind.
            return true
        },
    })

    return (
        <>
            <EditorHeader asset={asset} onClose={onClose}>
                <UndoButtons history={history} />
                <div className="ms-auto flex items-center gap-1">
                    <Button type="button" variant="ghost" onClick={onCancel}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" onClick={apply}>
                        {m.common_apply()}
                    </Button>
                </div>
            </EditorHeader>
            <div className="flex min-h-0 flex-1 bg-surface-canvas max-md:flex-col">
                <aside
                    inert
                    className="w-56 shrink-0 overflow-hidden bg-surface-raised p-2 opacity-50 max-lg:hidden">
                    <h3 className="flex h-8 items-center px-2 text-xs font-medium">
                        {m.image_layers_label()}
                    </h3>
                    {layers}
                </aside>
                <div className="relative min-h-0 min-w-0 flex-1">
                    <CropCanvas
                        ref={canvas}
                        document={document}
                        layer={layer}
                        natural={natural}
                        images={images}
                        history={history}
                        canvasView={canvasView}
                    />
                    <CropToolbar history={history} natural={natural} />
                </div>
                <aside
                    aria-label={m.image_crop_label()}
                    data-image-inspector="true"
                    className="grid shrink-0 content-start gap-4 overflow-y-auto bg-surface-raised p-4 max-md:max-h-[38dvh] md:w-68">
                    <CropPanel history={history} natural={natural} />
                </aside>
            </div>
        </>
    )
}
