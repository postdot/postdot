import {
    ADJUSTMENTS,
    adjustmentMin,
    colorMatrix,
    FILTER_NAMES,
    FILTERS,
    filterOf,
    type Filter,
    type ImageDocument,
    type ImageLayer,
    isAdjusted,
    NO_ADJUSTMENTS,
} from '@postdot/image-model'
import { newCanvas } from '@postdot/image-paint'
import { Button } from '@postdot/ui/components/button'
import { useEffect, useRef } from 'react'

import * as m from '@/paraglide/messages.js'

import { adjustPixels } from '../canvas/adjust-pixels'
import type { LayerImages } from '../canvas/layer-images'
import type { History } from '../model/use-history'
import { RangeRow } from './range-row'
import { keepFocus, Section } from './section'

const NAMES = {
    brightness: () => m.image_brightness_label(),
    contrast: () => m.image_contrast_label(),
    saturation: () => m.image_saturation_label(),
    warmth: () => m.image_warmth_label(),
    tint: () => m.image_tint_label(),
    fade: () => m.image_fade_label(),
}

const FILTER_LABELS: Record<Filter, () => string> = {
    none: () => m.image_filter_none(),
    vivid: () => m.image_filter_vivid_label(),
    golden: () => m.image_filter_golden_label(),
    cool: () => m.image_filter_cool_label(),
    soft: () => m.image_filter_soft_label(),
    faded: () => m.image_filter_faded_label(),
    dramatic: () => m.image_filter_dramatic_label(),
    mono: () => m.image_filter_mono_label(),
    noir: () => m.image_filter_noir_label(),
}

/** The filters, each shown on the picture itself, then the settings they are made of. */
export function AdjustSection({
    history,
    layer,
    images,
}: {
    readonly history: History<ImageDocument>
    readonly layer: ImageLayer
    readonly images: LayerImages
}) {
    const set = (adjustments: ImageLayer['adjustments']) =>
        history.apply(current => ({
            ...current,
            layers: current.layers.map(item =>
                item.id === layer.id && item.kind === 'image' ? { ...item, adjustments } : item
            ),
        }))
    const picture = images.get(layer.assetId)
    const chosen = filterOf(layer.adjustments)
    return (
        <>
            {picture ? (
                <Section title={m.image_filters_label()}>
                    <div
                        role="group"
                        aria-label={m.image_filters_label()}
                        className="grid grid-cols-3 gap-1.5">
                        {FILTER_NAMES.map(name => (
                            <button
                                key={name}
                                type="button"
                                aria-pressed={name === chosen}
                                data-image-filter={name}
                                className="group grid gap-1 rounded-md text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground"
                                onMouseDown={keepFocus}
                                onClick={() => set(FILTERS[name])}>
                                <FilterPreview picture={picture} name={name} />
                                <span className="truncate">{FILTER_LABELS[name]()}</span>
                            </button>
                        ))}
                    </div>
                </Section>
            ) : null}
            <Section
                title={m.image_adjust_label()}
                action={
                    isAdjusted(layer.adjustments) ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => set(NO_ADJUSTMENTS)}>
                            {m.media_editor_reset()}
                        </Button>
                    ) : null
                }>
                <div className="grid gap-1.5">
                    {ADJUSTMENTS.map(name => (
                        <RangeRow
                            key={name}
                            label={NAMES[name]()}
                            value={layer.adjustments[name]}
                            min={adjustmentMin(name)}
                            onStart={history.begin}
                            onChange={value => set({ ...layer.adjustments, [name]: value })}
                            onEnd={history.commit}
                        />
                    ))}
                </div>
            </Section>
        </>
    )
}

const SIDE = 120

function FilterPreview({
    picture,
    name,
}: {
    readonly picture: HTMLImageElement
    readonly name: Filter
}) {
    const canvas = useRef<HTMLCanvasElement>(null)
    useEffect(() => {
        // The middle of the picture, as a square.
        const side = Math.min(picture.width, picture.height)
        const small = newCanvas(SIDE, SIDE)
        const ctx = small.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(
            picture,
            (picture.width - side) / 2,
            (picture.height - side) / 2,
            side,
            side,
            0,
            0,
            SIDE,
            SIDE
        )
        adjustPixels(small, colorMatrix(FILTERS[name]), canvas.current!)
    }, [picture, name])
    return (
        <canvas
            ref={canvas}
            aria-hidden="true"
            width={SIDE}
            height={SIDE}
            className="aspect-square w-full rounded-md group-aria-pressed:ring-2 group-aria-pressed:ring-primary group-aria-pressed:ring-offset-2 group-aria-pressed:ring-offset-surface-raised"
        />
    )
}
