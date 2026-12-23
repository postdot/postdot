import * as m from '@/paraglide/messages.js'

import { setRatio, splitAngle, straighten, type CropState } from '../model/crop'
import type { Size } from '../model/image-document'
import type { History } from '../model/use-history'
import { RangeRow } from './range-row'
import { Section, ShapeRow } from './section'

const RATIOS: [string, number, () => string][] = [
    ['1:1', 1, () => m.image_preset_square_label()],
    ['4:5', 4 / 5, () => m.image_preset_portrait_label()],
    ['16:9', 16 / 9, () => m.image_preset_wide_label()],
    ['9:16', 9 / 16, () => m.image_preset_story_label()],
]

export function CropPanel({
    history,
    natural,
}: {
    readonly history: History<CropState>
    readonly natural: Size
}) {
    const { ratio, frame } = history.document
    const { quarter, fine } = splitAngle(frame.angle)
    const upright = Math.abs(quarter) % 180 === 0
    const own = upright ? natural.width / natural.height : natural.height / natural.width
    const near = (value: number) => ratio !== null && Math.abs(ratio - value) < 1e-6
    const choose = (value: number | null) =>
        history.update(current => setRatio(current, natural, value))
    const taken = RATIOS.some(([, value]) => near(value))
    return (
        <>
            <Section title={m.media_editor_aspect()}>
                <div className="grid gap-0.5" role="group" aria-label={m.media_editor_aspect()}>
                    <ShapeRow
                        id="free"
                        name={m.media_editor_aspect_free()}
                        ratio={null}
                        pressed={ratio === null}
                        onClick={() => choose(null)}
                    />
                    <ShapeRow
                        id="original"
                        name={m.media_editor_aspect_source()}
                        ratio={own}
                        pressed={near(own) && !taken}
                        onClick={() => choose(own)}
                    />
                    {RATIOS.map(([detail, value, name]) => (
                        <ShapeRow
                            key={detail}
                            id={detail}
                            name={name()}
                            detail={detail}
                            ratio={value}
                            pressed={near(value)}
                            onClick={() => choose(value)}
                        />
                    ))}
                </div>
            </Section>
            <Section className="max-md:order-first">
                <RangeRow
                    label={m.media_editor_straighten()}
                    value={fine}
                    min={-45}
                    max={45}
                    step={0.5}
                    suffix="°"
                    onStart={history.begin}
                    onChange={angle =>
                        history.preview(current => straighten(current, natural, angle))
                    }
                    onEnd={history.commit}
                />
            </Section>
            <p dir="ltr" className="text-xs text-muted-foreground tabular-nums">
                {Math.round(frame.width)} × {Math.round(frame.height)}
            </p>
        </>
    )
}
