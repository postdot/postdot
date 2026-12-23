import { hexToHsv, type Hsv, hsvToHex, opaque, parseHex } from '@postdot/image-model'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { PipetteIcon } from '@solar-icons/react/linear/pipette'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import * as m from '@/paraglide/messages.js'

interface EyeDropperWindow {
    EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> }
}

const PALETTE = [
    '#ffffff',
    '#d4d4d4',
    '#737373',
    '#111111',
    '#ef4444',
    '#f97316',
    '#facc15',
    '#22c55e',
    '#14b8a6',
    '#0ea5e9',
    '#2563eb',
    '#8b5cf6',
    '#ec4899',
    '#fda4af',
    '#fde68a',
    '#bfdbfe',
]

const CHECKER = 'repeating-conic-gradient(#d4d4d4 0% 25%, #ffffff 0% 50%) 50% / 8px 8px'

export interface ColorEdits {
    readonly onStart: () => void
    readonly onChange: (color: string) => void
    readonly onEnd: () => void
}

interface ColorFieldProps extends ColorEdits {
    readonly label: string
    readonly value: string
    /** Colors taken from the image and its objects. */
    readonly used: readonly string[]
    readonly disabled?: boolean
    readonly className?: string
}

function drag(apply: (x: number, y: number) => void, edits: ColorEdits) {
    const at = (event: PointerEvent<HTMLElement>) => {
        const rect = event.currentTarget.getBoundingClientRect()
        apply(
            Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
            Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
        )
    }
    return {
        onPointerDown: (event: PointerEvent<HTMLElement>) => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            edits.onStart()
            at(event)
        },
        onPointerMove: (event: PointerEvent<HTMLElement>) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) at(event)
        },
        onLostPointerCapture: edits.onEnd,
    }
}

const thumb =
    'pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)]'
const track =
    'relative h-3.5 cursor-pointer touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover'

export function ColorPicker({
    value,
    used,
    onStart,
    onChange,
    onEnd,
}: Pick<ColorFieldProps, 'value' | 'used' | keyof ColorEdits>) {
    const edits = { onStart, onChange, onEnd }
    // Hue and saturation have no meaning in black or grey: remember the last ones
    // so that dragging through a corner does not lose them.
    const [hsv, setHsv] = useState(() => hexToHsv(value))
    const [draft, setDraft] = useState<string | null>(null)
    const emitted = useRef(value)
    if (emitted.current !== value) {
        emitted.current = value
        setHsv(hexToHsv(value))
    }

    function change(next: Hsv) {
        setHsv(next)
        emitted.current = hsvToHex(next)
        onChange(emitted.current)
    }

    function pick(color: string) {
        onStart()
        change(hexToHsv(color))
        onEnd()
    }

    function keys(step: (dx: number, dy: number) => Hsv) {
        return (event: KeyboardEvent) => {
            const by = event.shiftKey ? 0.1 : 0.01
            const move = {
                ArrowLeft: [-by, 0],
                ArrowRight: [by, 0],
                ArrowUp: [0, by],
                ArrowDown: [0, -by],
            }[event.key]
            if (!move) return
            event.preventDefault()
            event.stopPropagation()
            onStart()
            change(step(move[0]!, move[1]!))
            onEnd()
        }
    }

    const unit = (number: number) => Math.min(1, Math.max(0, number))
    const hue = hsvToHex({ h: hsv.h, s: 1, v: 1, a: 1 })
    const solid = hsvToHex({ ...hsv, a: 1 })
    const eyeDropper = (window as unknown as EyeDropperWindow).EyeDropper

    return (
        <div dir="ltr" className="grid w-60 grid-cols-1 gap-3">
            <div
                role="slider"
                tabIndex={0}
                aria-label={m.image_color_shade_label()}
                aria-valuenow={Math.round(hsv.s * 100)}
                aria-valuetext={`${Math.round(hsv.s * 100)}%, ${Math.round(hsv.v * 100)}%`}
                className="relative h-36 cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{
                    background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), ${hue}`,
                }}
                onKeyDown={keys((dx, dy) => ({
                    ...hsv,
                    s: unit(hsv.s + dx),
                    v: unit(hsv.v + dy),
                }))}
                {...drag((x, y) => change({ ...hsv, s: x, v: 1 - y }), edits)}>
                <span
                    className={thumb}
                    style={{
                        left: `${hsv.s * 100}%`,
                        top: `${(1 - hsv.v) * 100}%`,
                        backgroundColor: solid,
                    }}
                />
            </div>
            <div className="flex items-center gap-2.5">
                <div className="grid min-w-0 flex-1 gap-2.5">
                    <div
                        role="slider"
                        tabIndex={0}
                        aria-label={m.image_color_hue_label()}
                        aria-valuemin={0}
                        aria-valuemax={360}
                        aria-valuenow={Math.round(hsv.h)}
                        className={track}
                        style={{
                            background:
                                'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
                        }}
                        onKeyDown={keys((dx, dy) => ({
                            ...hsv,
                            h: unit(hsv.h / 360 + dx + dy) * 359.9,
                        }))}
                        {...drag(x => change({ ...hsv, h: x * 359.9 }), edits)}>
                        <span
                            className={cn(thumb, 'top-1/2')}
                            style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: hue }}
                        />
                    </div>
                    <div
                        role="slider"
                        tabIndex={0}
                        aria-label={m.image_opacity_label()}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(hsv.a * 100)}
                        className={track}
                        style={{
                            background: `linear-gradient(to right, transparent, ${solid}), ${CHECKER}`,
                        }}
                        onKeyDown={keys((dx, dy) => ({ ...hsv, a: unit(hsv.a + dx + dy) }))}
                        {...drag(x => change({ ...hsv, a: x }), edits)}>
                        <span
                            className={cn(thumb, 'top-1/2')}
                            style={{ left: `${hsv.a * 100}%`, backgroundColor: solid }}
                        />
                    </div>
                </div>
                {eyeDropper ? (
                    <IconButton
                        type="button"
                        variant="ghost"
                        label={m.image_color_pick_label()}
                        onClick={() => {
                            new eyeDropper().open().then(
                                result => pick(result.sRGBHex),
                                () => undefined
                            )
                        }}>
                        <PipetteIcon aria-hidden="true" />
                    </IconButton>
                ) : null}
            </div>
            <div className="flex h-8 items-center rounded-md bg-surface-inset text-xs focus-within:ring-1 focus-within:ring-field-focus focus-within:ring-inset">
                <input
                    aria-label={m.image_color_hex_label()}
                    spellCheck={false}
                    autoComplete="off"
                    className="h-full min-w-0 flex-1 bg-transparent px-2.5 uppercase tabular-nums outline-none max-md:text-base"
                    value={draft ?? opaque(value).slice(1)}
                    onFocus={event => event.currentTarget.select()}
                    onChange={event => {
                        setDraft(event.target.value)
                        const hex = parseHex(event.target.value)
                        // Apply complete colors while typing; three digits may be half of six.
                        if (hex && event.target.value.replace('#', '').length >= 6) pick(hex)
                    }}
                    onBlur={() => {
                        const hex = draft === null ? null : parseHex(draft)
                        setDraft(null)
                        if (hex && hex !== value) pick(hex)
                    }}
                    onKeyDown={event => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                    }}
                />
                <span className="px-2.5 text-muted-foreground tabular-nums">
                    {Math.round(hsv.a * 100)}%
                </span>
            </div>
            {used.length > 0 ? (
                <div className="grid gap-1.5">
                    <p className="text-xs text-muted-foreground">{m.image_color_used_label()}</p>
                    <Swatches colors={used} value={value} onPick={pick} />
                </div>
            ) : null}
            <Swatches colors={PALETTE} value={value} onPick={pick} />
        </div>
    )
}

function Swatches({
    colors,
    value,
    onPick,
}: {
    readonly colors: readonly string[]
    readonly value: string
    readonly onPick: (color: string) => void
}) {
    return (
        <div className="grid grid-cols-8 gap-1.5">
            {colors.map(color => (
                <button
                    key={color}
                    type="button"
                    aria-label={color.toUpperCase()}
                    aria-pressed={color === value}
                    className="aspect-square rounded-sm shadow-[inset_0_0_0_1px_rgb(128_128_128/0.35)] outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-1 aria-pressed:ring-offset-popover"
                    style={{ background: swatch(color) }}
                    onClick={() => onPick(color)}
                />
            ))}
        </div>
    )
}

export const swatch = (color: string) => `linear-gradient(${color}, ${color}), ${CHECKER}`

/** A color value: its swatch and code, opening the full picker. */
export function ColorField({
    label,
    value,
    used,
    disabled = false,
    className,
    ...edits
}: ColorFieldProps) {
    const { a } = hexToHsv(value)
    return (
        <Popover>
            <PopoverTrigger
                render={
                    <button
                        type="button"
                        disabled={disabled}
                        aria-label={`${label}, ${value.toUpperCase()}`}
                        className={cn(
                            'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-surface-inset px-2 text-xs outline-none hover:bg-surface-selected focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-expanded:bg-surface-selected pointer-coarse:h-10',
                            className
                        )}
                    />
                }>
                <span
                    aria-hidden="true"
                    className="size-4.5 shrink-0 rounded-sm shadow-[inset_0_0_0_1px_rgb(128_128_128/0.35)]"
                    style={{ background: swatch(value) }}
                />
                <span dir="ltr" className="tabular-nums">
                    {opaque(value).slice(1).toUpperCase()}
                </span>
                {a < 1 ? (
                    <span className="ms-auto text-muted-foreground tabular-nums">
                        {Math.round(a * 100)}%
                    </span>
                ) : null}
            </PopoverTrigger>
            <PopoverContent side="left" align="start" sideOffset={12}>
                <ColorPicker value={value} used={used} {...edits} />
            </PopoverContent>
        </Popover>
    )
}
