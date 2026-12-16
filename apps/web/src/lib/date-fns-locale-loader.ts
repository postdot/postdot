import { enUS, type Locale } from 'date-fns/locale'

import { getLocale } from '@/paraglide/runtime.js'

import { urduLocale } from './date-fns-locale-ur'

const loaded = new Map<string, Locale>()
const pending = new Map<string, Promise<Locale>>()

/** Exported for tests: the cache and fallback every locale load goes through. */
export function loadOnce(key: string, load: () => Promise<Locale>): Promise<Locale> {
    const ready = loaded.get(key)
    if (ready !== undefined) return Promise.resolve(ready)
    const running = pending.get(key)
    if (running !== undefined) return running

    const promise = load()
        .then(locale => {
            if (!locale) throw new Error(`Date locale ${key} chunk did not provide a locale`)
            loaded.set(key, locale)
            return locale
        })
        // A failed chunk load falls back to English for this attempt without
        // being cached, so the next call retries the import.
        .catch(() => enUS)
        .finally(() => {
            pending.delete(key)
        })
    pending.set(key, promise)
    return promise
}

/** The locale object if its chunk already loaded, mirroring lib/i18n's catalog check. */
export function getLoadedDateFnsLocale(key: string): Locale | undefined {
    return loaded.get(key === 'pt-pt' ? 'pt' : key)
}

/**
 * Load the one date-fns locale the calendar is showing. Importing every locale
 * up front put all 19 into a shared chunk that queue, editor, new-publication
 * and media routes also downloaded, although each reader uses one locale.
 */
export function loadDateFnsLocale(key: string): Promise<Locale> {
    switch (key) {
        case 'ar':
            return loadOnce(key, async () => (await import('date-fns/locale/ar')).ar)
        case 'de':
            return loadOnce(key, async () => (await import('date-fns/locale/de')).de)
        case 'es':
            return loadOnce(key, async () => (await import('date-fns/locale/es')).es)
        case 'fa':
            return loadOnce(key, async () => (await import('date-fns/locale/fa-IR')).faIR)
        case 'fr':
            return loadOnce(key, async () => (await import('date-fns/locale/fr')).fr)
        case 'hi':
            return loadOnce(key, async () => (await import('date-fns/locale/hi')).hi)
        case 'id':
            return loadOnce(key, async () => (await import('date-fns/locale/id')).id)
        case 'it':
            return loadOnce(key, async () => (await import('date-fns/locale/it')).it)
        case 'ja':
            return loadOnce(key, async () => (await import('date-fns/locale/ja')).ja)
        case 'ko':
            return loadOnce(key, async () => (await import('date-fns/locale/ko')).ko)
        case 'nl':
            return loadOnce(key, async () => (await import('date-fns/locale/nl')).nl)
        case 'pl':
            return loadOnce(key, async () => (await import('date-fns/locale/pl')).pl)
        case 'pt':
        case 'pt-pt':
            return loadOnce('pt', async () => (await import('date-fns/locale/pt')).pt)
        case 'ru':
            return loadOnce(key, async () => (await import('date-fns/locale/ru')).ru)
        case 'th':
            return loadOnce(key, async () => (await import('date-fns/locale/th')).th)
        case 'tr':
            return loadOnce(key, async () => (await import('date-fns/locale/tr')).tr)
        case 'ur':
            return loadOnce(key, async () => urduLocale)
        case 'vi':
            return loadOnce(key, async () => (await import('date-fns/locale/vi')).vi)
        case 'zh':
            return loadOnce(key, async () => (await import('date-fns/locale/zh-CN')).zhCN)
        default:
            return Promise.resolve(enUS)
    }
}

// Start fetching the reader's locale as early as possible so it downloads in
// parallel with the route data, mirroring the catalog preload in lib/i18n.
if (typeof window !== 'undefined') {
    const initialLocale = getLocale()
    if (initialLocale !== 'en') {
        void loadDateFnsLocale(initialLocale).catch(() => undefined)
    }
}
