import { cn } from '@postdot/ui/lib/utils'
import type { MouseEvent, ReactNode } from 'react'

export function Section({
    title,
    action,
    className,
    children,
}: {
    readonly title?: string
    readonly action?: ReactNode
    readonly className?: string
    readonly children?: ReactNode
}) {
    return (
        <section className={cn('grid gap-2', className)}>
            {title ? (
                <div className="flex h-7 items-center justify-between">
                    <h3 className="text-xs font-medium">{title}</h3>
                    {action}
                </div>
            ) : null}
            {children}
        </section>
    )
}

/**
 * For buttons pressed with the mouse while working on the page: the keyboard stays there,
 * so the next Enter or Space is not taken for a second press.
 */
export const keepFocus = (event: MouseEvent) => event.preventDefault()

/** Two fields side by side. */
export const row = 'grid grid-cols-2 gap-2'

/** One choice among a few, side by side in one field. */
export const segment =
    'h-7 flex-1 rounded-[2px] px-0 hover:bg-transparent hover:text-foreground data-pressed:bg-surface-raised data-pressed:text-foreground data-pressed:shadow-sm dark:data-pressed:bg-surface-control-hover pointer-coarse:h-9'
export const segments = 'h-8 gap-0.5 rounded-md bg-surface-inset p-0.5 pointer-coarse:h-10'

/** A shape to choose, drawn at its proportions. */
export function ShapeRow({
    name,
    detail,
    ratio,
    pressed,
    id,
    onClick,
}: {
    readonly name: string
    readonly detail?: string
    /** Null draws a loose frame. */
    readonly ratio: number | null
    readonly pressed: boolean
    readonly id: string
    readonly onClick: () => void
}) {
    const width = ratio === null ? 14 : Math.min(16, 16 * ratio)
    const height = ratio === null ? 14 : Math.min(16, 16 / ratio)
    return (
        <button
            type="button"
            aria-pressed={pressed}
            data-image-preset={id}
            className="-mx-2 flex h-8 items-center gap-2 rounded-md px-2 text-start text-xs outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-surface-selected pointer-coarse:h-10"
            onMouseDown={keepFocus}
            onClick={onClick}>
            <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center">
                <span
                    className={cn(
                        'rounded-[2px] border-[1.5px] border-current',
                        ratio === null && 'border-dashed'
                    )}
                    style={{ width, height }}
                />
            </span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {detail ? (
                <span dir="ltr" className="text-muted-foreground tabular-nums">
                    {detail}
                </span>
            ) : null}
        </button>
    )
}
