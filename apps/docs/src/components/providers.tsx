import { useRouterState } from '@tanstack/react-router'
import { ClientThemeProvider } from '@wrksz/themes/client'
import { ThemeScript } from '@wrksz/themes/script'
import { RootProvider } from 'fumadocs-ui/provider/tanstack'
import type { ReactNode } from 'react'

import { i18nUI, type DocsLanguage } from '@/lib/i18n'

/** The default language has no URL prefix; French pages live under `/fr/`. */
export function localeFromPathname(pathname: string): DocsLanguage {
    return pathname === '/fr' || pathname.startsWith('/fr/') ? 'fr' : 'en'
}

const themeOptions = {
    attribute: 'class',
    defaultTheme: 'light',
    storage: 'localStorage',
    storageKey: 'theme',
    enableSystem: true,
    disableTransitionOnChange: 'background-color 0s, color 0s',
} as const

/** Sets the theme before the first paint; the prerendered HTML cannot know it. */
export function PublicThemeScript() {
    return <ThemeScript {...themeOptions} />
}

export function Providers({ children }: { children: ReactNode }) {
    const pathname = useRouterState({ select: state => state.location.pathname })
    return (
        <ClientThemeProvider {...themeOptions}>
            <RootProvider
                theme={{ enabled: false }}
                i18n={i18nUI.provider(localeFromPathname(pathname))}
                search={{ options: { type: 'static', api: '/api/search' } }}>
                {children}
            </RootProvider>
        </ClientThemeProvider>
    )
}
