import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'

import * as m from '@/paraglide/messages.js'

/**
 * First paint of a publication list (audit S19).
 *
 * It reproduces the Queue's list rather than announcing a read: a raised panel
 * of rows on the same grid as a real row — box, time, thumbnail, title, channel
 * marks — so the panel keeps its height when the publications arrive. A row is
 * 48 px, what a real row measures. The count is what a first screen holds, not
 * how many publications exist.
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
                        className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-0 gap-y-1 rounded-md px-2 py-2.5 page-sm:grid-cols-[auto_11.5rem_2.5rem_minmax(0,1fr)_auto_auto_auto] page-sm:gap-x-3 [grid-template-areas:'check_time_actions''main_main_thumb''channels_channels_work'] page-sm:[grid-template-areas:'check_time_thumb_main_channels_work_actions']">
                        <Skeleton className="size-4 rounded-sm [grid-area:check]" />
                        <Skeleton className="h-3.5 w-14 [grid-area:time]" />
                        <Skeleton className="size-7 rounded-md [grid-area:thumb]" />
                        <div className="min-w-0 [grid-area:main]">
                            <Skeleton className="h-3.5 w-2/3" />
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5 [grid-area:channels]">
                            <Skeleton className="size-6 shrink-0 rounded-full" />
                            <Skeleton className="size-6 shrink-0 rounded-full" />
                        </div>
                    </div>
                ))}
            </div>
        </SkeletonRegion>
    )
}
