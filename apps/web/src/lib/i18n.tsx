import { DirectionProvider } from '@base-ui/react/direction-provider'
import { DialogCloseLabel } from '@postdot/ui/components/dialog-close-label'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createContext, useContext } from 'react'

import { authApi } from '@/lib/auth-api'
import { isLocaleLoaded, loadLocale } from '@/lib/i18n-store.js'
import { localeDir } from '@/lib/locale-direction.js'
import { common_close } from '@/paraglide/messages.js'
import { getLocale, setLocale, type Locale } from '@/paraglide/runtime.js'

interface LanguageContextValue {
    readonly locale: Locale
    readonly setLocale: (locale: Locale) => Promise<void>
    readonly catalogVersion: number
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

/**
 * The document carries the interface language and its writing direction, so the
 * browser lays out the first paint of an RTL locale correctly and assistive
 * technology reads the page in the right language. Every locale change runs it
 * again from the provider effect below.
 */
export function applyDocumentLocale(locale: string) {
    if (typeof document === 'undefined') return
    document.documentElement.lang = locale
    document.documentElement.dir = localeDir(locale)
}

// Start fetching the active non-English catalog as early as possible so it downloads
// in parallel with initial route loaders before the first render.
if (typeof window !== 'undefined') {
    const initialLocale = getLocale()
    applyDocumentLocale(initialLocale)
    if (initialLocale !== 'en' && !isLocaleLoaded(initialLocale)) {
        void loadLocale(initialLocale).catch(() => undefined)
    }
}

export function LanguageProvider({ children }: { readonly children: ReactNode }) {
    const [locale, setCurrentLocale] = useState<Locale>(() => getLocale())
    const [settledLocale, setSettledLocale] = useState<Locale | null>(() => {
        const current = getLocale()
        return isLocaleLoaded(current) ? current : null
    })
    const [catalogVersion, setLoadedVersion] = useState(0)

    useEffect(() => {
        applyDocumentLocale(locale)
        if (locale === 'en' || isLocaleLoaded(locale)) {
            setSettledLocale(locale)
            return
        }
        let cancelled = false
        void loadLocale(locale)
            .catch(() => undefined)
            .finally(() => {
                if (!cancelled) {
                    setSettledLocale(locale)
                    setLoadedVersion(v => v + 1)
                }
            })
        return () => {
            cancelled = true
        }
    }, [locale])

    const changeLocale = useCallback(async (nextLocale: Locale) => {
        // Record the choice before the catalog is fetched: the stored locale is what a reload
        // reads, and loading first left a window in which a navigation booted in the old
        // language. setLocale writes the storage synchronously, the fetch cannot.
        await setLocale(nextLocale, { reload: false })
        if (nextLocale !== 'en' && !isLocaleLoaded(nextLocale)) {
            await loadLocale(nextLocale)
        }
        // Switch the writing direction with the catalog so an RTL target flips in the
        // same frame as its copy, instead of waiting for the effect below.
        applyDocumentLocale(nextLocale)
        setSettledLocale(nextLocale)
        setCurrentLocale(nextLocale)
        setLoadedVersion(v => v + 1)
        // Keep the account language in step so alerts render in this language.
        // Logged-out changes simply have no account to update yet.
        void authApi.setAccountLanguage(nextLocale).catch(() => undefined)
    }, [])

    const value = useMemo<LanguageContextValue>(
        () => ({ locale, setLocale: changeLocale, catalogVersion }),
        [catalogVersion, changeLocale, locale]
    )

    if (settledLocale === null) {
        return <div className="min-h-screen bg-background text-foreground" aria-busy="true" />
    }

    return (
        <LanguageContext.Provider value={value}>
            <DirectionProvider direction={localeDir(locale)}>
                <DialogCloseLabel value={common_close({}, { locale })}>{children}</DialogCloseLabel>
            </DirectionProvider>
        </LanguageContext.Provider>
    )
}

export function useLanguage(): LanguageContextValue {
    const context = useContext(LanguageContext)
    if (context === null) {
        throw new Error('useLanguage must be used inside LanguageProvider')
    }
    return context
}
