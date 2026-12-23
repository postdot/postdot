import { cn } from '@postdot/ui/lib/utils'
import { useRef, useState, type PointerEvent, type ReactNode } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'

interface NumberFieldProps {
    readonly label: string
    /** One letter or an icon; dragging it sideways changes the value. */
    readonly mark: ReactNode
    readonly value: number
    readonly suffix?: string
    readonly min?: number
    readonly max?: number
    readonly step?: number
    readonly digits?: number
    readonly disabled?: boolean
    readonly className?: string
    /** `key` groups the changes of one interaction into one undo step. */
    readonly onChange: (value: number) => void
    readonly onScrubStart: () => void
    readonly onScrubEnd: () => void
}

/**
 * Hands the keyboard back to the page. A plain blur leaves the focus nowhere, and the
 * dialog then returns it to the field, which would swallow the next shortcut.
 */
function leave(input: HTMLInputElement) {
    const canvas = input
        .closest('[data-image-editor]')
        ?.querySelector<HTMLElement>('[data-image-canvas]')
    if (canvas) canvas.focus({ preventScroll: true })
    else input.blur()
}

/** A compact number: type it, use the arrows (Shift for ten), or drag its mark. */
export function NumberField({
    label,
    mark,
    value,
    suffix = '',
    min = -Infinity,
    max = Infinity,
    step = 1,
    digits = 0,
    disabled = false,
    className,
    onChange,
    onScrubStart,
    onScrubEnd,
}: NumberFieldProps) {
    const [draft, setDraft] = useState<string | null>(null)
    const scrub = useRef<{ x: number; value: number } | null>(null)
    const factor = 10 ** digits
    const round = (next: number) => Math.round(next * factor) / factor
    const shown = `${round(value)}`
    const limit = (next: number) => round(Math.min(max, Math.max(min, next)))

    function commit() {
        if (draft === null) return
        const typed = Number.parseFloat(draft.replace(',', '.'))
        setDraft(null)
        if (Number.isFinite(typed) && limit(typed) !== round(value)) onChange(limit(typed))
    }

    function startScrub(event: PointerEvent<HTMLSpanElement>) {
        if (disabled || event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        scrub.current = { x: event.clientX, value }
        onScrubStart()
    }

    function endScrub() {
        if (scrub.current === null) return
        scrub.current = null
        onScrubEnd()
    }

    return (
        <label
            className={cn(
                'flex h-8 min-w-0 items-center rounded-md bg-surface-inset text-xs transition-colors focus-within:bg-surface-field focus-within:ring-1 focus-within:ring-field-focus focus-within:ring-inset hover:not-focus-within:bg-surface-selected pointer-coarse:h-10',
                disabled && 'pointer-events-none opacity-50',
                className
            )}>
            <ActionTooltip label={label}>
                <span
                    aria-hidden="true"
                    className="flex h-full w-7 shrink-0 cursor-ew-resize touch-none items-center justify-center text-muted-foreground select-none [&_svg]:size-3.5"
                    onPointerDown={startScrub}
                    onPointerMove={event => {
                        if (scrub.current === null) return
                        const moved = event.clientX - scrub.current.x
                        onChange(
                            limit(scrub.current.value + moved * step * (event.shiftKey ? 10 : 1))
                        )
                    }}
                    onPointerUp={endScrub}
                    onPointerCancel={endScrub}>
                    {mark}
                </span>
            </ActionTooltip>
            <input
                role="spinbutton"
                inputMode="decimal"
                autoComplete="off"
                aria-label={label}
                aria-valuenow={round(value)}
                aria-valuemin={Number.isFinite(min) ? min : undefined}
                aria-valuemax={Number.isFinite(max) ? max : undefined}
                disabled={disabled}
                className="h-full w-full min-w-0 bg-transparent pe-2 tabular-nums outline-none max-md:text-base"
                value={draft ?? `${shown}${suffix}`}
                onFocus={event => {
                    setDraft(shown)
                    const input = event.currentTarget
                    requestAnimationFrame(() => input.select())
                }}
                onChange={event => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={event => {
                    if (event.key === 'Enter') {
                        leave(event.currentTarget)
                    } else if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        const input = event.currentTarget
                        setDraft(null)
                        // The blur handler still holds the discarded draft in this render.
                        requestAnimationFrame(() => leave(input))
                    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                        event.preventDefault()
                        const from = Number.parseFloat((draft ?? shown).replace(',', '.'))
                        const by = step * (event.shiftKey ? 10 : 1)
                        const next = limit(
                            (Number.isFinite(from) ? from : value) +
                                (event.key === 'ArrowUp' ? by : -by)
                        )
                        setDraft(`${next}`)
                        onChange(next)
                    }
                }}
            />
        </label>
    )
}
