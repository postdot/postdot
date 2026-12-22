import { Button } from '@postdot/ui/components/button'
import type { CropValue } from '@zriz/core'
import type { Cropper as CropperApi } from '@zriz/react'
import { useEffect, useRef, useState } from 'react'

import {
    Cropper,
    CropperAngle,
    CropperAspect,
    CropperAspectItem,
    CropperDial,
    CropperFlip,
    CropperReset,
    CropperRotate,
    CropperViewport,
} from '@/components/media-cropper'
import * as m from '@/paraglide/messages.js'

import type { Size } from './image-document'

/** Crops one image of the document. The original stays: reopening it starts from here. */
export function CropView({
    src,
    crop,
    onApply,
    onCancel,
}: {
    readonly src: string
    readonly crop: CropValue | null
    readonly onApply: (crop: CropValue, size: Size) => void
    readonly onCancel: () => void
}) {
    const cropper = useRef<CropperApi>(null)
    const [ready, setReady] = useState(false)

    function apply() {
        const plan = cropper.current?.getPixelCrop()
        if (!cropper.current || !plan) return
        onApply(cropper.current.getValue(), { width: plan.width, height: plan.height })
    }

    const applyRef = useRef(apply)
    applyRef.current = apply
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (
                event.key !== 'Enter' ||
                (event.target as Element).closest('button:not([role="radio"])')
            )
                return
            event.preventDefault()
            applyRef.current()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [])

    return (
        <Cropper
            className="min-h-0 flex-1 bg-surface-canvas"
            actionsRef={cropper}
            src={src}
            defaultValue={crop ?? { aspect: 'original' }}
            onLoad={() => setReady(true)}>
            <CropperViewport className="min-h-0 flex-1" />
            <div className="grid shrink-0 gap-3 bg-surface-raised px-4 py-3 md:grid-cols-[1fr_minmax(0,24rem)_1fr] md:items-center">
                <div className="flex min-w-0 items-center gap-1 max-md:order-2 max-md:justify-center">
                    <CropperAspect>
                        <CropperAspectItem value="original">
                            {m.media_editor_aspect_source()}
                        </CropperAspectItem>
                        <CropperAspectItem value="free">
                            {m.media_editor_aspect_free()}
                        </CropperAspectItem>
                        <CropperAspectItem value={1}>1:1</CropperAspectItem>
                        <CropperAspectItem value={4 / 5}>4:5</CropperAspectItem>
                        <CropperAspectItem value={16 / 9}>16:9</CropperAspectItem>
                        <CropperAspectItem value={9 / 16}>9:16</CropperAspectItem>
                    </CropperAspect>
                </div>
                <div className="flex w-full items-end gap-1 max-md:order-1">
                    <CropperRotate className="mb-1" />
                    <div className="flex min-w-0 flex-1 flex-col items-center">
                        <CropperAngle />
                        <CropperDial className="w-full flex-none" />
                    </div>
                    <CropperFlip className="mb-1" />
                </div>
                <div className="flex items-center justify-end gap-2 max-md:order-3">
                    <CropperReset className="max-md:me-auto" />
                    <Button type="button" variant="ghost" onClick={onCancel}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" disabled={!ready} onClick={apply}>
                        {m.common_apply()}
                    </Button>
                </div>
            </div>
        </Cropper>
    )
}
