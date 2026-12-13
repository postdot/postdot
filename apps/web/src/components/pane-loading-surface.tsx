import { cn } from '@postdot/ui/lib/utils'

import * as m from '@/paraglide/messages.js'

/**
 * Suspense fallback for a lazy side pane. The dashboard keeps its own surface while the
 * chunk loads, so a slow connection reads as a pane still arriving rather than an
 * unlabelled blank screen. It carries no fill of its own: each caller passes the surface
 * its pane paints, so the fallback never flashes a different colour than the pane.
 */
export function PaneLoadingSurface({
    className,
    label,
}: {
    readonly className?: string
    readonly label?: string
}) {
    return (
        <div
            role="status"
            aria-label={label}
            data-pane-loading="true"
            className={cn(
                'flex h-full min-h-0 w-full flex-1 items-center justify-center gap-2 px-4 py-6 text-muted-foreground',
                className
            )}>
            <span
                aria-hidden="true"
                className="size-1.5 shrink-0 animate-pulse rounded-full bg-current motion-reduce:animate-none"
            />
            <span className="text-xs">{m.common_loading()}</span>
        </div>
    )
}
