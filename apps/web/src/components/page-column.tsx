import { cn } from '@postdot/ui/lib/utils'
import type { ReactNode } from 'react'

/**
 * The bounded, centered column of a page (SPEC-010 LAY-02; owner review, 2026-12-23). A page with
 * little on each line sits in the middle of the window at one of three widths; a work surface that
 * fills the window (Planning, Performance, Media) has no column. The page header takes the same
 * column, so a title always starts where its content starts.
 */
const pageColumnWidths = {
    /** Several blocks side by side: 80 rem. */
    dashboard: 'mx-auto max-w-7xl',
    /** Lists of peer objects, a post and its details: 64 rem. */
    management: 'mx-auto max-w-5xl',
    /** Forms and preferences: 48 rem. */
    reading: 'mx-auto max-w-3xl',
} as const

export type PageColumnVariant = keyof typeof pageColumnWidths

export function pageColumnClass(variant: PageColumnVariant | undefined) {
    return variant === undefined ? undefined : cn('w-full', pageColumnWidths[variant])
}

export function PageColumn({
    children,
    className,
    variant,
}: {
    readonly children: ReactNode
    readonly className?: string
    readonly variant: PageColumnVariant
}) {
    return (
        <div
            className={cn(
                'flex min-w-0 flex-1 flex-col [&>*]:min-w-0',
                pageColumnClass(variant),
                className
            )}
            data-page-column={variant}>
            {children}
        </div>
    )
}
