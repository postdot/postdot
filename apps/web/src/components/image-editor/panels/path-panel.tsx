import {
    pagePath,
    type ImageDocument,
    type PathCap,
    type PathJoin,
    type PathLayer,
} from '@postdot/image-model'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'

import * as m from '@/paraglide/messages.js'

import type { History } from '../model/use-history'
import type { Pen } from '../model/use-pen'
import { NumberField } from './number-field'
import { keepFocus, row, Section, segment, segments } from './section'

/** One choice in words, under its name. */
function Choice<Value extends string>({
    label,
    named = true,
    value,
    options,
    onChange,
}: {
    readonly label: string
    readonly named?: boolean
    readonly value: Value | null
    readonly options: readonly (readonly [Value, string])[]
    readonly onChange: (value: Value) => void
}) {
    return (
        <div className="grid gap-1">
            {named ? <span className="text-xs text-muted-foreground">{label}</span> : null}
            <ToggleGroup
                aria-label={label}
                className={cn(segments, 'w-full')}
                value={value === null ? [] : [value]}
                onValueChange={([next]) => {
                    if (next) onChange(next as Value)
                }}>
                {options.map(([option, name]) => (
                    <ToggleGroupItem
                        key={option}
                        value={option}
                        className={cn(segment, 'min-w-0 text-xs')}
                        onMouseDown={keepFocus}>
                        <span className="truncate">{name}</span>
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
        </div>
    )
}

/** What is said while a path is drawn, and the way out for who has no keyboard. */
export function PenSection({ pen, onDone }: { readonly pen: Pen; readonly onDone: () => void }) {
    return (
        <Section title={m.image_pen_label()} action={pen.draft ? <Done onDone={onDone} /> : null}>
            <p className="text-xs text-muted-foreground">{m.image_path_draw_hint()}</p>
        </Section>
    )
}

const Done = ({ onDone }: { readonly onDone: () => void }) => (
    <Button type="button" size="sm" variant="secondary" onMouseDown={keepFocus} onClick={onDone}>
        {m.common_done()}
    </Button>
)

/** The points of the path being shaped, also for who does not point at them. */
export function PointsSection({
    history,
    pen,
    layer,
}: {
    readonly history: History<ImageDocument>
    readonly pen: Pen
    readonly layer: PathLayer
}) {
    const { picked } = pen
    const count = layer.points.length
    const index = picked.length === 1 ? picked[0]! : null
    const point = index === null ? null : pagePath(layer)[index]!
    const smooth = pen.smooth()
    const step = (by: 1 | -1) =>
        pen.pick([index === null ? (by === 1 ? 0 : count - 1) : (index + by + count) % count])
    const scrub = { onScrubStart: history.begin, onScrubEnd: history.commit }
    return (
        <Section title={m.image_path_points_label()} action={<Done onDone={pen.leave} />}>
            <div className="flex items-center gap-1">
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.image_path_previous_label()}
                    onMouseDown={keepFocus}
                    onClick={() => step(-1)}>
                    <AltArrowLeftIcon aria-hidden="true" className="rtl:rotate-180" />
                </IconButton>
                <span
                    aria-live="polite"
                    className="min-w-0 flex-1 text-center text-xs tabular-nums">
                    {index === null
                        ? picked.length > 0
                            ? `${picked.length} / ${count}`
                            : count
                        : m.image_path_point_label({ number: index + 1, count })}
                </span>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.image_path_next_label()}
                    onMouseDown={keepFocus}
                    onClick={() => step(1)}>
                    <AltArrowRightIcon aria-hidden="true" className="rtl:rotate-180" />
                </IconButton>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.common_delete()}
                    shortcut="Del"
                    disabled={picked.length === 0}
                    onMouseDown={keepFocus}
                    onClick={pen.removePicked}>
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                </IconButton>
            </div>
            {picked.length === 0 ? (
                <p className="text-xs text-muted-foreground">{m.image_path_edit_hint()}</p>
            ) : (
                <Choice
                    named={false}
                    label={m.image_path_points_label()}
                    value={smooth === null ? null : smooth ? 'smooth' : 'corner'}
                    options={[
                        ['corner', m.image_path_corner_label()],
                        ['smooth', m.image_path_smooth_label()],
                    ]}
                    onChange={next => pen.join(picked, next === 'smooth')}
                />
            )}
            {point && index !== null ? (
                <div className={row}>
                    <NumberField
                        label={`${m.image_position_label()} X`}
                        mark="X"
                        value={point.x}
                        onChange={x => pen.place(index, { x }, `point x ${index}`)}
                        {...scrub}
                    />
                    <NumberField
                        label={`${m.image_position_label()} Y`}
                        mark="Y"
                        value={point.y}
                        onChange={y => pen.place(index, { y }, `point y ${index}`)}
                        {...scrub}
                    />
                </div>
            ) : null}
        </Section>
    )
}

/** How the line of a path ends and turns. */
export function LineLook({
    layer,
    onChange,
}: {
    readonly layer: PathLayer
    readonly onChange: (look: { cap: PathCap } | { join: PathJoin }) => void
}) {
    return (
        <Section>
            {layer.closed ? null : (
                <Choice
                    label={m.image_path_ends_label()}
                    value={layer.cap}
                    options={[
                        ['round', m.image_path_round_label()],
                        ['butt', m.image_path_flat_label()],
                        ['square', m.image_path_square_label()],
                    ]}
                    onChange={cap => onChange({ cap })}
                />
            )}
            <Choice
                label={m.image_path_corners_label()}
                value={layer.join}
                options={[
                    ['round', m.image_path_round_label()],
                    ['miter', m.image_path_sharp_label()],
                ]}
                onChange={join => onChange({ join })}
            />
        </Section>
    )
}
