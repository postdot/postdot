import { use } from 'react'

import type { DocsLanguage } from '../i18n'
import type { SiteCopy } from './types'

export type { SiteCopy }

/**
 * One module per language, imported on demand.
 *
 * The public chrome surrounds the landing page, so its text must not grow
 * with the number of languages the site publishes: each entry below becomes
 * its own chunk, and a reader downloads the language they read. The type is
 * a `Record`, so a new language cannot be added to `i18n.ts` without its
 * module existing here.
 */
const loaders: Record<DocsLanguage, () => Promise<{ default: SiteCopy }>> = {
    en: () => import('./en'),
    fr: () => import('./fr'),
    es: () => import('./es'),
    de: () => import('./de'),
    it: () => import('./it'),
    pt: () => import('./pt'),
    nl: () => import('./nl'),
    pl: () => import('./pl'),
    ja: () => import('./ja'),
    zh: () => import('./zh'),
    ko: () => import('./ko'),
    id: () => import('./id'),
    ru: () => import('./ru'),
    tr: () => import('./tr'),
    vi: () => import('./vi'),
    th: () => import('./th'),
    hi: () => import('./hi'),
    'pt-pt': () => import('./pt-pt'),
    ar: () => import('./ar'),
    fa: () => import('./fa'),
    ur: () => import('./ur'),
}

const pending = new Map<DocsLanguage, Promise<SiteCopy>>()
const loaded = new Map<DocsLanguage, SiteCopy>()

function copyOf(locale: DocsLanguage): Promise<SiteCopy> {
    const cached = pending.get(locale)
    if (cached) return cached

    const promise = loaders[locale]().then(module => {
        loaded.set(locale, module.default)
        return module.default
    })
    promise.catch(() => {
        if (pending.get(locale) === promise) pending.delete(locale)
    })
    pending.set(locale, promise)
    return promise
}

/**
 * Fetches the text of the public chrome for a locale, without rendering
 * anything. A route calls this before it renders, so `useSiteCopy` reads a
 * promise that is already settled: React then renders the text instead of
 * suspending, which keeps it in the HTML rather than in a placeholder that
 * only a script reveals.
 */
export function preloadSiteCopy(locale: DocsLanguage): Promise<SiteCopy> {
    return copyOf(locale)
}

/** Text of the public chrome, in the language of the reader. */
export function useSiteCopy(locale: DocsLanguage): SiteCopy {
    return use(copyOf(locale))
}

/** The copy of a locale already in memory, or `undefined` before its chunk loads. */
export function peekSiteCopy(locale: DocsLanguage): SiteCopy | undefined {
    return loaded.get(locale)
}
