import { SolarProvider } from '@solar-icons/react'
import { createRootRoute, Outlet, type ErrorComponentProps } from '@tanstack/react-router'

import { AppErrorState, NotFoundState } from '@/components/app-error-state'
import { LanguageProvider } from '@/lib/i18n'
import { ThemeProvider } from '@/lib/theme'

export const Route = createRootRoute({
    component: RootLayout,
    errorComponent: RootError,
    notFoundComponent: NotFoundState,
})

function RootError({ reset }: ErrorComponentProps) {
    return <AppErrorState reset={reset} />
}

function RootLayout() {
    return (
        <ThemeProvider>
            <LanguageProvider>
                <SolarProvider size={24} strokeWidth={2}>
                    <div className="min-h-screen bg-background text-foreground">
                        <Outlet />
                    </div>
                </SolarProvider>
            </LanguageProvider>
        </ThemeProvider>
    )
}
