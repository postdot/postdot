import { describe, expect, it } from 'bun:test'

import { catalogs, resolveLocale, supportedLocales, translate, type MessageKey } from './i18n'

describe('mobile catalogs', () => {
    it('ship all 8 Studio languages', () => {
        expect([...supportedLocales]).toEqual(['en', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'pl'])
    })

    it('give every locale the same keys as English, with no empty text', () => {
        const englishKeys = Object.keys(catalogs.en).sort()
        expect(englishKeys.length).toBeGreaterThan(0)
        for (const locale of supportedLocales) {
            expect(Object.keys(catalogs[locale]).sort()).toEqual(englishKeys)
            for (const value of Object.values(catalogs[locale])) {
                expect(value.trim().length).toBeGreaterThan(0)
            }
        }
    })

    it('use no em dash or en dash in any locale', () => {
        for (const locale of supportedLocales) {
            for (const [key, value] of Object.entries(catalogs[locale])) {
                expect(value, `${locale}.${key}`).not.toContain('—')
                expect(value, `${locale}.${key}`).not.toContain('–')
            }
        }
    })

    it('never call a Postdot installation an instance', () => {
        for (const locale of supportedLocales) {
            for (const value of Object.values(catalogs[locale])) {
                expect(/\binstance\b/i.test(value)).toBe(false)
            }
        }
    })

    it('name the settings screen with settings_title in every locale', () => {
        /* cspell:disable */
        const expected: Record<string, string> = {
            en: 'Settings',
            fr: 'Paramètres',
            de: 'Einstellungen',
            es: 'Configuración',
            it: 'Impostazioni',
            pt: 'Configurações',
            nl: 'Instellingen',
            pl: 'Ustawienia',
        }
        /* cspell:enable */
        for (const locale of supportedLocales) {
            expect(translate(locale, 'settings_title')).toBe(expected[locale])
        }
    })

    it('keep the media picker labels in every locale', () => {
        const keys: readonly MessageKey[] = [
            'media_add',
            'media_remove',
            'media_permission_denied',
            'media_permission_denied_settings',
            'media_upload_failed',
            'media_open_settings',
            'media_pick_failed',
        ]
        for (const locale of supportedLocales) {
            for (const key of keys) {
                expect(translate(locale, key).trim().length).toBeGreaterThan(0)
            }
        }
    })

    it('use typographic apostrophes in French text', () => {
        const french = Object.values(catalogs.fr).join(' ')
        expect(french).toContain('’')
        expect(french).not.toContain("'")
    })
})

describe('resolveLocale', () => {
    it('maps the three new language tags and keeps the fallback', () => {
        expect(resolveLocale('pt-BR')).toBe('pt')
        expect(resolveLocale('nl-NL')).toBe('nl')
        expect(resolveLocale('pl-PL')).toBe('pl')
        expect(resolveLocale('fr-CA')).toBe('fr')
        expect(resolveLocale('zh-CN')).toBe('en')
        expect(resolveLocale(null)).toBe('en')
        expect(resolveLocale(undefined)).toBe('en')
    })
})
