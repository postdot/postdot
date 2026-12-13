import { defineI18n } from 'fumadocs-core/i18n'
import { defineI18nUI } from 'fumadocs-ui/i18n'

import { deDocsChrome, deUI } from './de-catalog'
import { esDocsChrome, esUI } from './es-catalog'
import { frDocsChrome, frUI } from './fr-catalog'
import { itDocsChrome, itUI } from './it-catalog'
import { nlDocsChrome, nlUI } from './nl-catalog'
import { plDocsChrome, plUI } from './pl-catalog'
import { ptDocsChrome, ptUI } from './pt-catalog'

/**
 * Documentation languages. English keeps its historical URLs (`/docs/...`):
 * `hideLocale: 'default-locale'` shows the prefix only for the other
 * languages (`/fr/docs/...`, `/es/docs/...`, `/de/docs/...`, `/it/docs/...`,
 * `/pt/docs/...`, `/nl/docs/...`, `/pl/docs/...`). Untranslated pages fall
 * back to English content, so no locale tree has broken links or missing
 * pages.
 *
 * `parser: 'dot'` is what makes `page.fr.mdx` the French version of
 * `page.mdx`, and `meta.fr.json` the French sidebar of a folder.
 */
export const i18n = defineI18n({
    languages: ['en', 'fr', 'es', 'de', 'it', 'pt', 'nl', 'pl'],
    defaultLanguage: 'en',
    hideLocale: 'default-locale',
    fallbackLanguage: 'en',
    parser: 'dot',
})

export const i18nUI = defineI18nUI(i18n, {
    en: { displayName: 'English' },
    fr: frUI,
    es: esUI,
    de: deUI,
    it: itUI,
    pt: ptUI,
    nl: nlUI,
    pl: plUI,
})

export type DocsLanguage = (typeof i18n.languages)[number]

/** English, served without a prefix. */
export const defaultLocale: DocsLanguage = i18n.defaultLanguage

/** Every locale that lives under a prefix. */
export const translatedLocales: DocsLanguage[] = i18n.languages.filter(
    locale => locale !== defaultLocale
)

/**
 * The locale a route parameter names, or `undefined` for anything else.
 *
 * Routes validate `$lang` against this before they resolve a page, so
 * `/xx/docs/...` is a 404 instead of a page tree for a language that does not
 * exist.
 */
export function parseLocale(value: string | undefined | null): DocsLanguage | undefined {
    return i18n.languages.find(language => language === value)
}

/** The locale a pathname is written in; English when it carries no prefix. */
export function localeFromPathname(pathname: string): DocsLanguage {
    const [first] = pathname.split('/').filter(Boolean)
    return parseLocale(first) ?? defaultLocale
}

/**
 * The same page in another locale, keeping its query string and fragment.
 *
 * `/fr/docs/installation` read in Spanish is `/es/docs/installation`, and read
 * in English is `/docs/installation`: the prefix moves, the page does not.
 */
export function localizePath(url: string, locale: DocsLanguage): string {
    if (!url.startsWith('/') || url.startsWith('//')) return url

    const end = url.search(/[?#]/)
    const pathname = end === -1 ? url : url.slice(0, end)
    const suffix = end === -1 ? '' : url.slice(end)
    const [first] = pathname.split('/').filter(Boolean)
    const unprefixed = parseLocale(first) ? pathname.slice(first!.length + 1) || '/' : pathname

    if (locale === defaultLocale) return unprefixed + suffix
    return `/${locale}${unprefixed === '/' ? '' : unprefixed}${suffix}`
}

/**
 * The locale a reader picked by hand, kept for a year. It records an explicit
 * choice rather than a guess, so a later visit can honour it without asking
 * again.
 */
export const LOCALE_COOKIE = 'postdot-locale'

export function rememberLocale(locale: DocsLanguage) {
    if (typeof document === 'undefined') return
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${365 * 24 * 60 * 60}; SameSite=Lax`
}

/**
 * The interface and chrome strings of a locale, or `null` for English (whose
 * strings are the literals in the components).
 *
 * One map for the whole site: the layout, the page head, the page actions and
 * the feedback form all read their labels from here, so a locale cannot be
 * complete in one place and missing in another.
 */
export function docsChromeFor(locale: string | undefined | null) {
    switch (locale) {
        case 'fr':
            return frDocsChrome
        case 'es':
            return esDocsChrome
        case 'de':
            return deDocsChrome
        case 'it':
            return itDocsChrome
        case 'pt':
            return ptDocsChrome
        case 'nl':
            return nlDocsChrome
        case 'pl':
            return plDocsChrome
        default:
            return null
    }
}

/**
 * Slugs that have a real French file (the empty slug is the French root).
 * Keep in sync with the `*.fr.mdx` files under `content/docs`; `check:i18n`
 * fails when the two drift apart.
 */
export const FR_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Spanish file (the empty slug is the Spanish root).
 * Keep in sync with the `*.es.mdx` files under `content/docs`.
 */
export const ES_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real German file (the empty slug is the German root).
 * Keep in sync with the `*.de.mdx` files under `content/docs`.
 */
export const DE_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Italian file (the empty slug is the Italian root).
 * Keep in sync with the `*.it.mdx` files under `content/docs`.
 */
export const IT_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Dutch file (the empty slug is the Dutch root).
 * Keep in sync with the `*.nl.mdx` files under `content/docs`.
 */
export const NL_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Polish file (the empty slug is the Polish root).
 * Keep in sync with the `*.pl.mdx` files under `content/docs`.
 */
export const PL_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/**
 * Slugs that have a real Portuguese file (the empty slug is the Portuguese root).
 * Keep in sync with the `*.pt.mdx` files under `content/docs`.
 */
export const PT_TRANSLATED_DOC_SLUGS = [
    '',
    'concepts',
    'first-publication',
    'help',
    'channels',
    'projects',
    'assistant',
    'connect-your-agent',
    'self-hosting',
    'installation',
    'upgrade',
    'mcp',
] as const

/** The declared translations of every prefixed locale, checked against disk by `check:i18n`. */
export const TRANSLATED_DOC_SLUGS_BY_LOCALE: Record<string, readonly string[]> = {
    fr: FR_TRANSLATED_DOC_SLUGS,
    es: ES_TRANSLATED_DOC_SLUGS,
    de: DE_TRANSLATED_DOC_SLUGS,
    it: IT_TRANSLATED_DOC_SLUGS,
    pt: PT_TRANSLATED_DOC_SLUGS,
    nl: NL_TRANSLATED_DOC_SLUGS,
    pl: PL_TRANSLATED_DOC_SLUGS,
}

const BCP47_BY_LOCALE: Record<string, string> = {
    fr: 'fr-FR',
    es: 'es-ES',
    de: 'de-DE',
    it: 'it-IT',
    pt: 'pt-BR',
    nl: 'nl-NL',
    pl: 'pl-PL',
}

/** `fr-FR`/`es-ES`/`de-DE`/`it-IT`/`pt-BR`/`nl-NL`/`pl-PL` only where the page itself is translated; fallback pages stay `en-US`. */
export function inLanguageForPathname(pathname: string) {
    for (const [locale, slugs] of Object.entries(TRANSLATED_DOC_SLUGS_BY_LOCALE)) {
        const prefix = `/${locale}/docs`
        if (!pathname.startsWith(prefix)) continue
        const slug = pathname.slice(prefix.length).replace(/^\//, '')
        return slugs.includes(slug) ? (BCP47_BY_LOCALE[locale] ?? 'en-US') : 'en-US'
    }
    return 'en-US'
}
