import { Button } from '@postdot/ui/components/button'

import * as m from '@/paraglide/messages.js'

import { ADJUSTMENTS, isAdjusted, NO_ADJUSTMENTS } from '../model/adjustments'
import type { ImageDocument, ImageLayer } from '../model/image-document'
import type { History } from '../model/use-history'
import { RangeRow } from './range-row'
import { Section } from './section'

const NAMES = {
    brightness: () => m.image_brightness_label(),
    contrast: () => m.image_contrast_label(),
    saturation: () => m.image_saturation_label(),
    warmth: () => m.image_warmth_label(),
}

export function AdjustSection({
    history,
    layer,
}: {
    readonly history: History<ImageDocument>
    readonly layer: ImageLayer
}) {
    const set = (adjustments: ImageLayer['adjustments']) =>
        history.apply(current => ({
            ...current,
            layers: current.layers.map(item =>
                item.id === layer.id && item.kind === 'image' ? { ...item, adjustments } : item
            ),
        }))
    return (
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
                        onStart={history.begin}
                        onChange={value => set({ ...layer.adjustments, [name]: value })}
                        onEnd={history.commit}
                    />
                ))}
            </div>
        </Section>
    )
}
