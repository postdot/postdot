import { useRouter, useRouterState } from '@tanstack/react-router'
import { ClientThemeProvider } from '@wrksz/themes/client'
import { ThemeScript } from '@wrksz/themes/script'
import { RootProvider } from 'fumadocs-ui/provider/tanstack'
import { type ReactNode, useCallback, useMemo } from 'react'

import { i18nUI, localizePath, localeFromPathname, parseLocale, rememberLocale } from '@/lib/i18n'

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
    const router = useRouter()
    const href = useRouterState({ select: state => state.location.href })
    const pathname = useRouterState({ select: state => state.location.pathname })
    const locale = localeFromPathname(pathname)

    /**
     * A language is a different URL, not a reload: the switcher writes the
     * same page — query string and fragment included — under the new prefix,
     * and the router renders it in place. The choice is also remembered, so
     * the next visit does not ask again.
     */
    const onLocaleChange = useCallback(
        (next: string) => {
            const target = parseLocale(next)
            if (!target) return
            rememberLocale(target)
            void router.navigate({ href: localizePath(href, target) })
        },
        [href, router]
    )

    const i18n = useMemo(
        () => ({ ...i18nUI.provider(locale), onLocaleChange }),
        [locale, onLocaleChange]
    )

    return (
        <ClientThemeProvider {...themeOptions}>
            <RootProvider
                theme={{ enabled: false }}
                i18n={i18n}
                search={{ options: { type: 'static', api: '/api/search' } }}>
                {children}
            </RootProvider>
        </ClientThemeProvider>
    )
}
