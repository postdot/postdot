import { DialogCloseLabel } from '@postdot/ui/components/dialog-close-label'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createContext, useContext } from 'react'

import { isLocaleLoaded, loadLocale } from '@/lib/i18n-store.js'
import { common_close } from '@/paraglide/messages.js'
import { getLocale, getTextDirection, setLocale, type Locale } from '@/paraglide/runtime.js'

interface LanguageContextValue {
    readonly locale: Locale
    readonly setLocale: (locale: Locale) => Promise<void>
    readonly catalogVersion: number
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

// Start fetching the active non-English catalog as early as possible so it downloads
// in parallel with initial route loaders before the first render.
if (typeof window !== 'undefined') {
    const initialLocale = getLocale()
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
        document.documentElement.lang = locale
        document.documentElement.dir = getTextDirection(locale)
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
        if (nextLocale !== 'en' && !isLocaleLoaded(nextLocale)) {
            await loadLocale(nextLocale)
        }
        await setLocale(nextLocale, { reload: false })
        setSettledLocale(nextLocale)
        setCurrentLocale(nextLocale)
        setLoadedVersion(v => v + 1)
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
            <DialogCloseLabel value={common_close({}, { locale })}>{children}</DialogCloseLabel>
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
