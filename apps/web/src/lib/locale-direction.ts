/**
 * Writing direction of the Studio interface locales. Arabic, Persian and Urdu are the
 * right-to-left catalogs; every other shipped catalog reads left to right.
 */
const RTL_LOCALES: ReadonlySet<string> = new Set(['ar', 'fa', 'ur'])

export function isRtlLocale(locale: string): boolean {
    return RTL_LOCALES.has(locale)
}

export function localeDir(locale: string): 'ltr' | 'rtl' {
    return isRtlLocale(locale) ? 'rtl' : 'ltr'
}

export function isRtlDocument(): boolean {
    return typeof document !== 'undefined' && document.documentElement.dir === 'rtl'
}
