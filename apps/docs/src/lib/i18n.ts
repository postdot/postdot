import { defineI18n } from 'fumadocs-core/i18n'
import { defineI18nUI } from 'fumadocs-ui/i18n'

import { frUI } from './fr-catalog'

/**
 * Documentation languages. English keeps its historical URLs (`/docs/...`):
 * `hideLocale: 'default-locale'` shows the prefix only for French
 * (`/fr/docs/...`). Untranslated pages fall back to English content, so the
 * French tree never has broken links or missing pages.
 */
export const i18n = defineI18n({
    languages: ['en', 'fr'],
    defaultLanguage: 'en',
    hideLocale: 'default-locale',
    fallbackLanguage: 'en',
})

export const i18nUI = defineI18nUI(i18n, {
    en: { displayName: 'English' },
    fr: frUI,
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

/** `fr-FR` only where the page itself is French; fallback pages stay `en-US`. */
export function inLanguageForPathname(pathname: string) {
    if (!pathname.startsWith('/fr/docs')) return 'en-US'
    const slug = pathname.slice('/fr/docs'.length).replace(/^\//, '')
    return (FR_TRANSLATED_DOC_SLUGS as readonly string[]).includes(slug) ? 'fr-FR' : 'en-US'
}
