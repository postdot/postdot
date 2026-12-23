import { cn } from '@postdot/ui/lib/utils'
import type { ReactNode } from 'react'

/**
 * Bounded content column for pages whose job is not a work surface (SPEC-010 LAY-02). A page keeps
 * one column for all its content blocks. Every column starts at the same left edge, so the title
 * and the content stay in place from one page to the next.
 */
const columnWidths = {
    /** Lists of peer objects and their actions: 64 rem. */
    management: 'max-w-5xl',
    /** Forms and preferences: 36 rem. */
    reading: 'max-w-xl',
} as const

export function PageColumn({
    children,
    className,
    variant,
}: {
    readonly children: ReactNode
    readonly className?: string
    readonly variant: keyof typeof columnWidths
}) {
    return (
        <div
            className={cn(
                'flex w-full min-w-0 flex-1 flex-col [&>*]:min-w-0',
                columnWidths[variant],
                className
            )}
            data-page-column={variant}>
            {children}
        </div>
    )
}
