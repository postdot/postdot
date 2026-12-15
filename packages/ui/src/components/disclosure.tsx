'use client'

import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import * as React from 'react'

import { cn } from '../lib/utils'

/**
 * The one disclosure (ADR-103 §2, audit S14). A native `<details>` keeps the
 * behaviour — keyboard support, find-in-page, no JavaScript state — and the
 * primitive supplies the affordance: no browser triangle, one chevron that
 * points at the content it opens.
 */
function Disclosure({
    children,
    className,
    summary,
    summaryClassName,
    ...props
}: Omit<React.ComponentProps<'details'>, 'children'> & {
    readonly children?: React.ReactNode
    readonly summary: React.ReactNode
    readonly summaryClassName?: string
}) {
    return (
        <details
            data-slot="disclosure"
            className={cn('group/disclosure min-w-0', className)}
            {...props}>
            <summary
                data-slot="disclosure-trigger"
                className={cn(
                    'flex cursor-pointer list-none items-center justify-between gap-3 marker:hidden [&::-webkit-details-marker]:hidden',
                    summaryClassName
                )}>
                {summary}
                <AltArrowDownIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) ease-(--ease-out-quart) group-open/disclosure:rotate-180"
                />
            </summary>
            {children}
        </details>
    )
}

export { Disclosure }
