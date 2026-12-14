import { use } from 'react'

import type { DocsLanguage } from './i18n'
import { preloadSiteCopy, type SiteCopy } from './site-copy'

/**
 * The documentation interface strings of a locale, plus Postdot's own docs
 * chrome. Fumadocs keys are flat `Record<string, string>` entries; the chrome
 * is the nested labels the docs components read.
 */
export interface DocsChrome {
    navHome: string
    navBlog: string
    navAlternatives: string
    apiDescription: (title: string, method: string | number) => string
    pageActions: {
        groupLabel: string
        copyMarkdown: string
        copied: string
        viewMarkdown: string
        openInClaude: string
        openInChatGPT: string
        claudeLabel: string
        chatgptLabel: string
        copiedStatus: string
        copyFailedStatus: string
        prompt: (url: string) => string
    }
    feedback: {
        title: string
        yes: string
        no: string
        thanks: string
        openDiscussion: string
        yourFeedback: string
        placeholderGood: string
        placeholderBad: string
        send: string
        sending: string
        publicNote: string
        failed: string
    }
}

interface Catalog {
    ui: Record<string, string>
    chrome: DocsChrome
}

/**
 * One catalog module per prefixed language, imported on demand.
 *
 * Every locale is its own chunk: a reader downloads the catalog of the
 * language they read, and adding another language adds a chunk nobody else
 * pays for. English has no catalog module: its Fumadocs strings are the
 * literals in the components, and its chrome reads as `null`.
 */
const catalogLoaders: Record<Exclude<DocsLanguage, 'en'>, () => Promise<{ default: Catalog }>> = {
    fr: async () => {
        const m = await import('./fr-catalog')
        return { default: { ui: m.frUI, chrome: m.frDocsChrome } }
    },
    es: async () => {
        const m = await import('./es-catalog')
        return { default: { ui: m.esUI, chrome: m.esDocsChrome } }
    },
    de: async () => {
        const m = await import('./de-catalog')
        return { default: { ui: m.deUI, chrome: m.deDocsChrome } }
    },
    it: async () => {
        const m = await import('./it-catalog')
        return { default: { ui: m.itUI, chrome: m.itDocsChrome } }
    },
    pt: async () => {
        const m = await import('./pt-catalog')
        return { default: { ui: m.ptUI, chrome: m.ptDocsChrome } }
    },
    nl: async () => {
        const m = await import('./nl-catalog')
        return { default: { ui: m.nlUI, chrome: m.nlDocsChrome } }
    },
    pl: async () => {
        const m = await import('./pl-catalog')
        return { default: { ui: m.plUI, chrome: m.plDocsChrome } }
    },
    ja: async () => {
        const m = await import('./ja-catalog')
        return { default: { ui: m.jaUI, chrome: m.jaDocsChrome } }
    },
    zh: async () => {
        const m = await import('./zh-catalog')
        return { default: { ui: m.zhUI, chrome: m.zhDocsChrome } }
    },
    ko: async () => {
        const m = await import('./ko-catalog')
        return { default: { ui: m.koUI, chrome: m.koDocsChrome } }
    },
    id: async () => {
        const m = await import('./id-catalog')
        return { default: { ui: m.idUI, chrome: m.idDocsChrome } }
    },
    ru: async () => {
        const m = await import('./ru-catalog')
        return { default: { ui: m.ruUI, chrome: m.ruDocsChrome } }
    },
    tr: async () => {
        const m = await import('./tr-catalog')
        return { default: { ui: m.trUI, chrome: m.trDocsChrome } }
    },
    vi: async () => {
        const m = await import('./vi-catalog')
        return { default: { ui: m.viUI, chrome: m.viDocsChrome } }
    },
    th: async () => {
        const m = await import('./th-catalog')
        return { default: { ui: m.thUI, chrome: m.thDocsChrome } }
    },
    hi: async () => {
        const m = await import('./hi-catalog')
        return { default: { ui: m.hiUI, chrome: m.hiDocsChrome } }
    },
    'pt-pt': async () => {
        const m = await import('./pt-pt-catalog')
        return { default: { ui: m.ptPtUI, chrome: m.ptPtDocsChrome } }
    },
    ar: async () => {
        const m = await import('./ar-catalog')
        return { default: { ui: m.arUI, chrome: m.arDocsChrome } }
    },
    fa: async () => {
        const m = await import('./fa-catalog')
        return { default: { ui: m.faUI, chrome: m.faDocsChrome } }
    },
    ur: async () => {
        const m = await import('./ur-catalog')
        return { default: { ui: m.urUI, chrome: m.urDocsChrome } }
    },
}

export interface LocaleBundle {
    /** Fumadocs UI strings of the locale, `{ displayName }` only for English. */
    ui: Record<string, string>
    /** Postdot docs chrome of the locale, `null` for English. */
    chrome: DocsChrome | null
    /** Public header, footer and landing copy of the locale. */
    site: SiteCopy
}

const pending = new Map<DocsLanguage, Promise<LocaleBundle>>()
const loaded = new Map<DocsLanguage, LocaleBundle>()

async function loadBundle(locale: DocsLanguage): Promise<LocaleBundle> {
    const sitePromise = preloadSiteCopy(locale)
    if (locale === 'en') {
        const site = await sitePromise
        return { ui: { displayName: 'English' }, chrome: null, site }
    }
    const [catalog, site] = await Promise.all([catalogLoaders[locale](), sitePromise])
    return { ui: catalog.default.ui, chrome: catalog.default.chrome, site }
}

function bundleOf(locale: DocsLanguage): Promise<LocaleBundle> {
    const cached = pending.get(locale)
    if (cached) return cached

    const promise = loadBundle(locale).then(bundle => {
        loaded.set(locale, bundle)
        return bundle
    })
    // A failed chunk fetch must not poison this locale for the session: the
    // next caller retries the import instead of reusing the rejection.
    promise.catch(() => {
        if (pending.get(locale) === promise) pending.delete(locale)
    })
    pending.set(locale, promise)
    return promise
}

/**
 * Fetches the catalog and the public copy of a locale, without rendering
 * anything. Route loaders call this before they render, so the components
 * below read settled promises and render in the first HTML, with no flash
 * and no hydration mismatch.
 */
export function preloadLocale(locale: DocsLanguage): Promise<LocaleBundle> {
    return bundleOf(locale)
}

/** The catalog and public copy of a locale, suspending until its chunk is in memory. */
export function useLocaleBundle(locale: DocsLanguage): LocaleBundle {
    return use(bundleOf(locale))
}

/** The bundle of a locale already in memory, or `undefined` before its chunk loads. */
export function peekLocaleBundle(
    locale: DocsLanguage | string | undefined | null
): LocaleBundle | undefined {
    if (!locale) return undefined
    return loaded.get(locale as DocsLanguage)
}

/**
 * The interface and chrome strings of a locale, or `null` for English (whose
 * strings are the literals in the components) and for a locale whose chunk
 * has not loaded yet.
 *
 * The root provider resolves the bundle of the current locale before any docs
 * component renders, so by the time a component reads its chrome here the
 * chunk is in memory and this read is synchronous.
 */
export function docsChromeFor(locale: string | undefined | null): DocsChrome | null {
    return peekLocaleBundle(locale)?.chrome ?? null
}
