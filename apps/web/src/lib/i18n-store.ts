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
                const mod = (await import('@/locales/fr.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.fr = mod
                return mod
            }
            case 'es': {
                const mod = (await import('@/locales/es.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.es = mod
                return mod
            }
            case 'de': {
                const mod = (await import('@/locales/de.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.de = mod
                return mod
            }
            case 'it': {
                const mod = (await import('@/locales/it.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.it = mod
                return mod
            }
            case 'pt': {
                const mod = (await import('@/locales/pt.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.pt = mod
                return mod
            }
            case 'nl': {
                const mod = (await import('@/locales/nl.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.nl = mod
                return mod
            }
            case 'pl': {
                const mod = (await import('@/locales/pl.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.pl = mod
                return mod
            }
            case 'ja': {
                const mod = (await import('@/locales/ja.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.ja = mod
                return mod
            }
            case 'zh': {
                const mod = (await import('@/locales/zh.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.zh = mod
                return mod
            }
            case 'ko': {
                const mod = (await import('@/locales/ko.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.ko = mod
                return mod
            }
            case 'id': {
                const mod = (await import('@/locales/id.js')).default as unknown as Record<
                    string,
                    Function
                >
                catalogs.id = mod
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
