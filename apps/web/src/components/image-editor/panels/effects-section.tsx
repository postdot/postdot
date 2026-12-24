import {
    createShadow,
    type Effects,
    type ImageDocument,
    type Layer,
    MAX_SHADOW,
    MAX_SOFTEN,
    patchLayers,
    type Shadow,
} from '@postdot/image-model'

import * as m from '@/paraglide/messages.js'

import type { History } from '../model/use-history'
import { BlurIcon } from './editor-icons'
import { NumberField } from './number-field'
import { OptionalColor } from './optional-color'
import { RangeRow } from './range-row'
import { row, Section } from './section'

/** The shadow, the blur and the grain of an object. */
export function EffectsSection({
    history,
    layer,
    used,
}: {
    readonly history: History<ImageDocument>
    readonly layer: Layer
    readonly used: readonly string[]
}) {
    const set = (patch: Partial<Effects>, key?: string) =>
        history.apply(
            current => patchLayers(current, [layer.id], () => patch),
            key && `${key} ${layer.id}`
        )
    const { shadow } = layer
    const cast = (patch: Partial<Shadow>, key?: string) =>
        shadow && set({ shadow: { ...shadow, ...patch } }, key)
    const scrub = { onScrubStart: history.begin, onScrubEnd: history.commit }
    const name = m.image_shadow_label()
    return (
        <>
            <OptionalColor
                {...{ history, used }}
                wide
                title={name}
                color={shadow?.color ?? null}
                onAdd={() => set({ shadow: createShadow(history.document.page) })}
                onRemove={() => set({ shadow: null })}
                onColor={color => cast({ color })}>
                <NumberField
                    label={`${name}, ${m.image_blur_soft_label()}`}
                    mark={<BlurIcon />}
                    value={shadow?.blur ?? 0}
                    min={0}
                    max={MAX_SHADOW}
                    onChange={blur => cast({ blur }, 'shadow blur')}
                    {...scrub}
                />
                <NumberField
                    label={`${name} X`}
                    mark="X"
                    value={shadow?.x ?? 0}
                    min={-MAX_SHADOW}
                    max={MAX_SHADOW}
                    onChange={x => cast({ x }, 'shadow x')}
                    {...scrub}
                />
                <NumberField
                    label={`${name} Y`}
                    mark="Y"
                    value={shadow?.y ?? 0}
                    min={-MAX_SHADOW}
                    max={MAX_SHADOW}
                    onChange={y => cast({ y }, 'shadow y')}
                    {...scrub}
                />
            </OptionalColor>
            <Section title={m.image_effects_label()}>
                <div className={row}>
                    <NumberField
                        label={m.image_blur_soft_label()}
                        mark={<BlurIcon />}
                        value={layer.soften}
                        min={0}
                        max={MAX_SOFTEN}
                        onChange={soften => set({ soften }, 'soften')}
                        {...scrub}
                    />
                </div>
                <RangeRow
                    label={m.image_grain_label()}
                    value={layer.grain}
                    min={0}
                    onStart={history.begin}
                    onChange={grain => set({ grain })}
                    onEnd={history.commit}
                />
            </Section>
        </>
    )
}
