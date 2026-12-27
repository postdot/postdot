export const catalogs: Record<string, Record<string, Function>> = {}
const pendingLoads: Partial<Record<string, Promise<Record<string, Function> | undefined>>> = {}

export function getLocaleTranslation(locale: string, key: string): Function | undefined {
    return catalogs[locale]?.[key]
}

export async function loadLocale(locale: string): Promise<Record<string, Function> | undefined> {
    if (locale === 'en') return undefined
    if (catalogs[locale]) return catalogs[locale]
    if (pendingLoads[locale]) return pendingLoads[locale]

    const load = (async () => {
        switch (locale) {
            case 'fr': {
                const mod = (await import('@/locales/fr.js')).default
                catalogs.fr = mod
                return mod
            }
            case 'es': {
                const mod = (await import('@/locales/es.js')).default
                catalogs.es = mod
                return mod
            }
            case 'de': {
                const mod = (await import('@/locales/de.js')).default
                catalogs.de = mod
                return mod
            }
            case 'it': {
                const mod = (await import('@/locales/it.js')).default
                catalogs.it = mod
                return mod
            }
            case 'pt': {
                const mod = (await import('@/locales/pt.js')).default
                catalogs.pt = mod
                return mod
            }
            case 'nl': {
                const mod = (await import('@/locales/nl.js')).default
                catalogs.nl = mod
                return mod
            }
            case 'pl': {
                const mod = (await import('@/locales/pl.js')).default
                catalogs.pl = mod
                return mod
            }
            case 'ja': {
                const mod = (await import('@/locales/ja.js')).default
                catalogs.ja = mod
                return mod
            }
            case 'zh': {
                const mod = (await import('@/locales/zh.js')).default
                catalogs.zh = mod
                return mod
            }
            case 'ko': {
                const mod = (await import('@/locales/ko.js')).default
                catalogs.ko = mod
                return mod
            }
            case 'id': {
                const mod = (await import('@/locales/id.js')).default
                catalogs.id = mod
                return mod
            }
            case 'ru': {
                const mod = (await import('@/locales/ru.js')).default
                catalogs.ru = mod
                return mod
            }
            case 'tr': {
                const mod = (await import('@/locales/tr.js')).default
                catalogs.tr = mod
                return mod
            }
            case 'vi': {
                const mod = (await import('@/locales/vi.js')).default
                catalogs.vi = mod
                return mod
            }
            case 'th': {
                const mod = (await import('@/locales/th.js')).default
                catalogs.th = mod
                return mod
            }
            case 'hi': {
                const mod = (await import('@/locales/hi.js')).default
                catalogs.hi = mod
                return mod
            }
            case 'pt-pt': {
                const mod = (await import('@/locales/pt-pt.js')).default
                catalogs['pt-pt'] = mod
                return mod
            }
            case 'ar': {
                const mod = (await import('@/locales/ar.js')).default
                catalogs.ar = mod
                return mod
            }
            case 'fa': {
                const mod = (await import('@/locales/fa.js')).default
                catalogs.fa = mod
                return mod
            }
            case 'ur': {
                const mod = (await import('@/locales/ur.js')).default
                catalogs.ur = mod
                return mod
            }
            default:
                return undefined
        }
    })().finally(() => {
        delete pendingLoads[locale]
    })

    pendingLoads[locale] = load
    return load
}

export function isLocaleLoaded(locale: string): boolean {
    return locale === 'en' || !!catalogs[locale]
}
