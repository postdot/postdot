import { describe, expect, it } from 'bun:test'

import { catalogs, supportedLocales } from './i18n'
import { appearanceLabelKey, appearanceValues, languageNameFor, languageOptions } from './pickers'

describe('languageOptions', () => {
    it('covers every supported locale exactly once, in the Studio order', () => {
        expect(languageOptions.map(option => option.value)).toEqual([...supportedLocales])
        expect(new Set(languageOptions.map(option => option.value)).size).toBe(
            supportedLocales.length
        )
    })

    it('labels each locale in its own language', () => {
        /* cspell:disable */
        const expected: Record<string, string> = {
            en: 'English',
            fr: 'Français',
            de: 'Deutsch',
            es: 'Español',
            it: 'Italiano',
            pt: 'Português',
            'pt-pt': 'Português (Portugal)',
            nl: 'Nederlands',
            pl: 'Polski',
            ja: '日本語',
            zh: '简体中文',
            ko: '한국어',
            id: 'Bahasa Indonesia',
            ru: 'Русский',
            tr: 'Türkçe',
            vi: 'Tiếng Việt',
            th: 'ไทย',
            hi: 'हिन्दी',
            ar: 'العربية',
            fa: 'فارسی',
            ur: 'اردو',
        }
        /* cspell:enable */
        for (const locale of supportedLocales) {
            expect(languageNameFor(locale)).toBe(expected[locale])
        }
        expect(new Set(languageOptions.map(option => option.label)).size).toBe(
            languageOptions.length
        )
    })
})

describe('appearanceLabelKey', () => {
    it('maps each preference to a catalog key present in every locale', () => {
        expect(appearanceValues).toEqual(['system', 'light', 'dark'])
        for (const value of appearanceValues) {
            const key = appearanceLabelKey(value)
            for (const locale of supportedLocales) {
                expect(catalogs[locale][key].trim().length).toBeGreaterThan(0)
            }
        }
    })
})
