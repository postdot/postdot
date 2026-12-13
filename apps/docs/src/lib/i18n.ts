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
