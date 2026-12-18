import type { ReactNode } from 'react'

/**
 * The head of one Performance tab (ADR-103 §2, audit R1).
 *
 * One heading says what the numbers below it are, and the controls that narrow them sit at
 * the end of the same row. Both tabs use this row, so the page has one toolbar and no section
 * composes its own. It is the page's own composition, not a shared primitive: it carries a
 * section heading, never the page title.
 */
export function PerformanceSectionHeader({
    children,
    heading,
    headingId,
}: {
    readonly children?: ReactNode
    readonly heading: string
    readonly headingId: string
}) {
    return (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2
                id={headingId}
                className="min-w-0 break-words font-heading text-lg leading-tight font-semibold">
                {heading}
            </h2>
            {/* A row that wraps keeps its controls at the trailing edge, as the page header does. */}
            {children ? (
                <div className="ms-auto flex min-w-0 flex-wrap items-center gap-1">{children}</div>
            ) : null}
        </div>
    )
}
