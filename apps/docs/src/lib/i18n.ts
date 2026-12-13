import { defineI18n } from 'fumadocs-core/i18n'
import { defineI18nUI } from 'fumadocs-ui/i18n'

import { deUI } from './de-catalog'
import { esUI } from './es-catalog'
import { frUI } from './fr-catalog'
import { itUI } from './it-catalog'
import { nlUI } from './nl-catalog'
import { plUI } from './pl-catalog'
import { ptUI } from './pt-catalog'

/**
 * Documentation languages. English keeps its historical URLs (`/docs/...`):
 * `hideLocale: 'default-locale'` shows the prefix only for the other
 * languages (`/fr/docs/...`, `/es/docs/...`, `/de/docs/...`, `/it/docs/...`,
 * `/pt/docs/...`, `/nl/docs/...`, `/pl/docs/...`). Untranslated
 * pages fall back to English content, so no locale tree has broken links or
 * missing pages.
 */
export const i18n = defineI18n({
    languages: ['en', 'fr', 'es', 'de', 'it', 'pt', 'nl', 'pl'],
    defaultLanguage: 'en',
    hideLocale: 'default-locale',
    fallbackLanguage: 'en',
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

/**
 * Slugs that have a real French file (the empty slug is the French root).
 * Keep in sync with the `*.fr.mdx` files under `content/docs`.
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

const TRANSLATED_SLUGS_BY_LOCALE: Record<string, readonly string[]> = {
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
    for (const [locale, slugs] of Object.entries(TRANSLATED_SLUGS_BY_LOCALE)) {
        const prefix = `/${locale}/docs`
        if (!pathname.startsWith(prefix)) continue
        const slug = pathname.slice(prefix.length).replace(/^\//, '')
        return (slugs as readonly string[]).includes(slug)
            ? (BCP47_BY_LOCALE[locale] ?? 'en-US')
            : 'en-US'
    }
    return 'en-US'
}
