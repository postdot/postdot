import { SolarProvider } from '@solar-icons/react'
import {
    createRootRoute,
    Outlet,
    useRouterState,
    type ErrorComponentProps,
} from '@tanstack/react-router'
import { useEffect } from 'react'

import { AppErrorState, NotFoundState } from '@/components/app-error-state'
import { LanguageProvider } from '@/lib/i18n'
import { ThemeProvider } from '@/lib/theme'
import { useRoutePendingSignal } from '@/lib/use-route-pending'

export const Route = createRootRoute({
    component: RootLayout,
    errorComponent: RootError,
    notFoundComponent: NotFoundState,
})

function RootError({ error, reset }: ErrorComponentProps) {
    return <AppErrorState error={error} reset={reset} />
}

function RootLayout() {
    return (
        <ThemeProvider>
            <LanguageProvider>
                <SolarProvider size={24} strokeWidth={2}>
                    <div className="min-h-screen bg-background text-foreground">
                        <RoutePendingIndicator />
                        <Outlet />
                    </div>
                </SolarProvider>
            </LanguageProvider>
        </ThemeProvider>
    )
}

/**
 * One calm signal for slow navigations, mounted once at the router root: the
 * previous page stays put under a thin indeterminate line while the route
 * chunk and loaders resolve. The line is decorative (`aria-hidden`); the
 * busy state travels on the main region instead of a live region.
 */
function RoutePendingIndicator() {
    const isPending = useRouterState({ select: state => state.status === 'pending' })
    const visible = useRoutePendingSignal(isPending)

    useEffect(() => {
        const main = document.querySelector('main') ?? document.querySelector('[role="main"]')
        main?.setAttribute('aria-busy', String(visible))
        return () => {
            main?.setAttribute('aria-busy', 'false')
        }
    }, [visible])

    if (!visible) return null

    return (
        <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-primary/15"
            data-route-pending="true">
            <span className="block h-full w-2/5 bg-primary" data-route-pending-bar="" />
        </div>
    )
}
