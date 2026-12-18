import { use } from 'react'

import type { DocsLanguage } from '../i18n'
import type { PublicCopy } from './types'

export type { PublicCopy }

/**
 * One module per language, imported on demand, in the same pattern as
 * `site-copy/index.ts`: a reader downloads only the language they read, and
 * a new language here cannot be added without its module existing.
 */
const loaders: Record<DocsLanguage, () => Promise<{ default: PublicCopy }>> = {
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

const pending = new Map<DocsLanguage, Promise<PublicCopy>>()
const loaded = new Map<DocsLanguage, PublicCopy>()

function copyOf(locale: DocsLanguage): Promise<PublicCopy> {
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

/** Fetches the public-page copy of a locale, without rendering anything. */
export function preloadPublicCopy(locale: DocsLanguage): Promise<PublicCopy> {
    return copyOf(locale)
}

/** The public-page copy of a locale, suspending until its chunk is in memory. */
export function usePublicCopy(locale: DocsLanguage): PublicCopy {
    return use(copyOf(locale))
}

/** The copy of a locale already in memory, or `undefined` before its chunk loads. */
export function peekPublicCopy(locale: DocsLanguage): PublicCopy | undefined {
    return loaded.get(locale)
}
