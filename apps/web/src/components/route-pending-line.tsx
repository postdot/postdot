import { useRouterState, type AnyRouter } from '@tanstack/react-router'

import { useRoutePendingSignal } from '@/lib/use-route-pending'

/** A thin indeterminate line at the top of the window: something is on its way. */
export function RoutePendingLine() {
    return (
        <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-primary/15"
            data-route-pending="true">
            <span className="block h-full w-2/5 bg-primary" data-route-pending-bar="" />
        </div>
    )
}

/**
 * The same line before any page exists. The router renders nothing until the first page has its
 * data, so a slow server used to leave a blank window with no sign of life.
 */
export function FirstPagePending({ router }: { readonly router: AnyRouter }) {
    const waiting = useRouterState({
        router,
        select: state => state.resolvedLocation === undefined && state.status === 'pending',
    })
    return useRoutePendingSignal(waiting) ? <RoutePendingLine /> : null
}
