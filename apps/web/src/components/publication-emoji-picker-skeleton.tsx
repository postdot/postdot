import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'

import * as m from '@/paraglide/messages.js'

export function EmojiGridSkeleton() {
    return (
        <div aria-hidden="true" className="grid grid-cols-8 gap-1 py-3">
            {Array.from({ length: 40 }, (_, index) => (
                <Skeleton key={index} className="size-7 justify-self-center rounded-md" />
            ))}
        </div>
    )
}

export function PublicationEmojiPickerSkeleton() {
    return (
        <SkeletonRegion className="h-[312px]" label={m.common_loading()}>
            <div aria-hidden="true" className="p-2">
                <Skeleton className="h-10" />
            </div>
            <div className="h-64 px-2">
                <EmojiGridSkeleton />
            </div>
        </SkeletonRegion>
    )
}
