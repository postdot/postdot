import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'

import * as m from '@/paraglide/messages.js'

/**
 * First paint of a publication list (audit S19).
 *
 * It reproduces the Queue's list rather than announcing a read: a raised panel
 * of rows on the same grid as a real row (#431) — two lines on a phone, one
 * flattened line on a page, in the order check, time, cover, channel marks,
 * title, state, menu — so the panel keeps its height when the publications
 * arrive. A row is 44 px, what a real row measures. The count is what a first
 * screen holds, not how many publications exist.
 */
export function PublicationListSkeleton({ rows = 6 }: { readonly rows?: number }) {
    return (
        <SkeletonRegion
            className="mt-4"
            data-publication-list-skeleton="true"
            label={m.common_loading()}>
            <div
                aria-hidden="true"
                data-loading-panel="true"
                className="rounded-lg border border-border bg-surface-raised p-1">
                {Array.from({ length: rows }, (_, index) => (
                    <div
                        key={index}
                        data-loading-row="true"
                        className="grid min-h-11 min-w-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 page-sm:flex page-sm:items-center page-sm:gap-x-3 [grid-template-areas:'check_main_chip_menu''check_meta_meta_work']">
                        <Skeleton className="size-4 rounded-sm [grid-area:check]" />
                        <div className="flex min-w-0 items-center gap-2 [grid-area:meta] page-sm:contents">
                            <Skeleton className="h-3.5 w-14 shrink-0" />
                            <Skeleton className="size-8 shrink-0 rounded-md" />
                            <div className="flex min-w-0 items-center gap-1.5">
                                <Skeleton className="size-6 shrink-0 rounded-full" />
                                <Skeleton className="size-6 shrink-0 rounded-full" />
                            </div>
                        </div>
                        <div className="min-w-0 [grid-area:main] page-sm:min-w-0 page-sm:flex-1">
                            <Skeleton className="h-3.5 w-2/3" />
                        </div>
                        <div className="flex min-w-0 items-center justify-end [grid-area:chip] page-sm:min-w-[7.5rem]">
                            <Skeleton className="h-5 w-16 rounded-full" />
                        </div>
                        <div className="flex items-center justify-end [grid-area:menu]">
                            <Skeleton className="size-7 rounded-md" />
                        </div>
                    </div>
                ))}
            </div>
        </SkeletonRegion>
    )
}
