import { describe, expect, it } from 'bun:test'

import { catalogs, supportedLocales } from './i18n'
import { appearanceLabelKey, appearanceValues, languageNameFor, languageOptions } from './pickers'

describe('languageOptions', () => {
    it('covers every supported locale exactly once', () => {
        expect(languageOptions.map(option => option.value).sort()).toEqual(
            [...supportedLocales].sort()
        )
    })

    it('labels each locale in its own language', () => {
        expect(languageNameFor('en')).toBe('English')
        expect(languageNameFor('pl')).toBe('Polski')
        expect(languageNameFor('pt')).toBe('Português')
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
