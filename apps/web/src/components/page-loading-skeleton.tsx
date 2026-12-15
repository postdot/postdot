import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'

import * as m from '@/paraglide/messages.js'

/**
 * Stands in for a page whose chunk or first read is still in flight (audit S19).
 *
 * It paints the frame the person is about to get — the header row with its title
 * and action, then a raised panel of rows — instead of a line of text, so the
 * arrival of the real page does not move the frame. Callers supply the page
 * padding: the route fallback owns its `main`, an existing page already has one.
 *
 * A row is 48 px, the height a list row measures in Studio, so the panel keeps
 * its height when the real rows arrive.
 */
export function PageLoadingSkeleton({ rows = 6 }: { readonly rows?: number }) {
    return (
        <SkeletonRegion
            className="w-full min-w-0"
            data-page-loading="true"
            label={m.common_loading()}>
            <div aria-hidden="true" className="flex items-center justify-between gap-4 pb-5">
                <div className="min-w-0 space-y-2">
                    <Skeleton className="h-7 w-32" />
                    <Skeleton className="h-3.5 w-56" />
                </div>
                <Skeleton className="h-9 w-28 shrink-0" />
            </div>
            <div
                aria-hidden="true"
                data-loading-panel="true"
                className="rounded-lg border border-border bg-surface-raised p-1">
                {Array.from({ length: rows }, (_, index) => (
                    <div
                        key={index}
                        data-loading-row="true"
                        className="flex min-h-12 items-center gap-3 rounded-md px-3 py-2.5">
                        <Skeleton className="size-7 shrink-0 rounded-md" />
                        <div className="min-w-0 flex-1">
                            <Skeleton className="h-3.5 w-1/3" />
                        </div>
                        <Skeleton className="h-7 w-16 shrink-0" />
                    </div>
                ))}
            </div>
        </SkeletonRegion>
    )
}
