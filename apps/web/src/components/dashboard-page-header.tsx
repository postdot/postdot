import { cn } from '@postdot/ui/lib/utils'
import type { ReactNode } from 'react'

/**
 * The one page header (ADR-103 §2): a left-aligned title that equals the navigation label, with the
 * page action on the same row. Only object pages (a post, a publication) pass `back`; sidebar
 * destinations never do.
 */
export function DashboardPageHeader({
    action,
    aside,
    back,
    children,
    column,
    description,
    tabs,
    title,
}: {
    readonly action?: ReactNode
    /** Stays beside the title: how the page is read, never what it does. */
    readonly aside?: ReactNode
    readonly back?: ReactNode
    readonly children?: ReactNode
    /** Aligns the header with the page's bounded content column (SPEC-010 LAY-01). */
    readonly column?: 'management' | 'reading'
    readonly description?: string
    /** Sibling pages of one destination, above the title that names the open one. */
    readonly tabs?: ReactNode
    readonly title: string
}) {
    return (
        <header
            className={cn(
                'min-w-0 pb-5',
                column === 'management' && 'w-full max-w-5xl',
                column === 'reading' && 'w-full max-w-xl'
            )}
            data-page-header="true">
            {tabs ? <div className="mb-6 min-w-0">{tabs}</div> : null}
            {back !== undefined ? <div className="-ms-2 mb-1 flex min-w-0">{back}</div> : null}
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                {/* On a phone the action keeps the title's row and the aside takes the next one. */}
                <div className="contents page-sm:flex page-sm:min-w-0 page-sm:flex-wrap page-sm:items-center page-sm:gap-x-4 page-sm:gap-y-2">
                    <h1
                        className="line-clamp-2 min-w-0 flex-1 break-words page-sm:flex-initial font-heading text-2xl leading-tight font-semibold"
                        dir="auto">
                        {title}
                    </h1>
                    {aside ? (
                        <div className="order-last flex w-full flex-wrap items-center gap-x-4 gap-y-2 page-sm:order-none page-sm:w-auto">
                            {aside}
                        </div>
                    ) : null}
                </div>
                {action ? (
                    <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
                        {action}
                    </div>
                ) : null}
            </div>
            {description ? (
                <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">
                    {description}
                </p>
            ) : null}
            {children}
        </header>
    )
}
