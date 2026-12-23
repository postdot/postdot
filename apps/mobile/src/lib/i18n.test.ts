import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'

import {
    catalogs,
    isRtlLocale,
    localeDirection,
    resolveLocale,
    supportedLocales,
    translate,
    type MessageKey,
    type MobileLocale,
} from './i18n'

/** The canonical order Studio and Docs ship. */
const studioOrder: readonly MobileLocale[] = [
    'en',
    'fr',
    'de',
    'es',
    'it',
    'pt',
    'pt-pt',
    'nl',
    'pl',
    'ja',
    'zh',
    'ko',
    'id',
    'ru',
    'tr',
    'vi',
    'th',
    'hi',
    'ar',
    'fa',
    'ur',
]

function placeholders(value: string): readonly string[] {
    return (value.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort()
}

describe('mobile catalogs', () => {
    it('ship all 21 Studio languages in the Studio order', () => {
        expect([...supportedLocales]).toEqual([...studioOrder])
        expect(Object.keys(catalogs)).toEqual([...studioOrder])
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

    it('keep every placeholder identical to English', () => {
        for (const locale of supportedLocales) {
            for (const [key, value] of Object.entries(catalogs[locale])) {
                expect(placeholders(value), `${locale}.${key}`).toEqual(
                    placeholders(catalogs.en[key as MessageKey])
                )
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

    it('keep the product name and translate the rest in every language', () => {
        for (const locale of supportedLocales) {
            expect(catalogs[locale].app_title).toBe('Postdot')
        }
        for (const locale of supportedLocales) {
            if (locale === 'en') continue
            const unchanged = Object.entries(catalogs[locale]).filter(
                ([key, value]) => value === catalogs.en[key as MessageKey]
            )
            // Brand marks and a few international words stay, but a catalog
            // that mirrors English is a copy, not a translation. French writes one more
            // word as English does, because "interactions" is the French noun too.
            expect(
                unchanged.length,
                `${locale}: ${unchanged.map(([key]) => key).join(',')}`
            ).toBeLessThanOrEqual(locale === 'fr' ? 12 : 11)
        }
    })

    it('keep the brand names intact in every language', () => {
        for (const locale of supportedLocales) {
            expect(translate(locale, 'api_key_hint'), locale).toContain('Studio')
            expect(translate(locale, 'connect_intro'), locale).toContain('Postdot')
            expect(translate(locale, 'not_postdot'), locale).toContain('Postdot')
        }
    })

    it('name the settings screen with settings_title in every locale', () => {
        /* cspell:disable */
        const expected: Record<MobileLocale, string> = {
            en: 'Settings',
            fr: 'Paramètres',
            de: 'Einstellungen',
            es: 'Configuración',
            it: 'Impostazioni',
            pt: 'Configurações',
            'pt-pt': 'Definições',
            nl: 'Instellingen',
            pl: 'Ustawienia',
            ja: '設定',
            zh: '设置',
            ko: '설정',
            id: 'Pengaturan',
            ru: 'Настройки',
            tr: 'Ayarlar',
            vi: 'Cài đặt',
            th: 'การตั้งค่า',
            hi: 'सेटिंग्स',
            ar: 'الإعدادات',
            fa: 'تنظیمات',
            ur: 'ترتیبات',
        }
        /* cspell:enable */
        for (const locale of supportedLocales) {
            expect(translate(locale, 'settings_title')).toBe(expected[locale])
        }
    })

    it('reuse the Studio wording for the catalogs Studio already ships', async () => {
        // The contract is parity with apps/web/messages, so the expectation is
        // read from the Studio catalogs instead of being copied here.
        const webDirectory = join(import.meta.dir, '../../../web')
        const keys = ['common_close', 'common_cancel', 'approval_requests_approve'] as const
        for (const locale of supportedLocales) {
            const studio = (await Bun.file(
                join(webDirectory, 'messages', `${locale}.json`)
            ).json()) as Record<string, string>
            for (const key of keys) {
                expect(translate(locale, key), `${locale}.${key}`).toBe(studio[key])
            }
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

    it('say every sentence in the script of their own language', () => {
        // One label was once added with its translations shifted by a language: Japanese read
        // Russian and Chinese read Turkish.
        const scripts = {
            ar: /\p{Script=Arabic}/u,
            fa: /\p{Script=Arabic}/u,
            ur: /\p{Script=Arabic}/u,
            hi: /\p{Script=Devanagari}/u,
            ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
            ko: /\p{Script=Hangul}/u,
            ru: /\p{Script=Cyrillic}/u,
            th: /\p{Script=Thai}/u,
            zh: /\p{Script=Han}/u,
        } as const
        const foreign: string[] = []
        for (const [locale, catalog] of Object.entries(catalogs)) {
            const own = locale in scripts ? scripts[locale as keyof typeof scripts] : undefined
            for (const [key, text] of Object.entries(catalog)) {
                const words = text.replace(/\{\w+\}|https?:\S+|Postdot|API|URL|@/g, '')
                if (words.replace(/[^\p{L}]/gu, '').length < 4) continue
                const wrong =
                    own === undefined
                        ? /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(words)
                        : !own.test(words)
                if (wrong) foreign.push(`${locale}.${key}: ${text}`)
            }
        }
        expect(foreign).toEqual([])
    })

    it('use typographic apostrophes in Turkish text', () => {
        const turkish = Object.values(catalogs.tr).join(' ')
        expect(turkish).toContain('’')
        expect(turkish).not.toContain("'")
    })
})

describe('resolveLocale', () => {
    it('keeps European Portuguese apart from Brazilian Portuguese', () => {
        expect(resolveLocale('pt-PT')).toBe('pt-pt')
        expect(resolveLocale('pt_PT')).toBe('pt-pt')
        expect(resolveLocale('pt-pt')).toBe('pt-pt')
        expect(resolveLocale('pt-BR')).toBe('pt')
        expect(resolveLocale('pt_BR')).toBe('pt')
        expect(resolveLocale('pt')).toBe('pt')
    })

    it('falls back to the base language for other regions and scripts', () => {
        expect(resolveLocale('zh-CN')).toBe('zh')
        expect(resolveLocale('zh-Hans')).toBe('zh')
        expect(resolveLocale('zh-TW')).toBe('zh')
        expect(resolveLocale('ar-SA')).toBe('ar')
        expect(resolveLocale('ar-EG')).toBe('ar')
        expect(resolveLocale('fr-CA')).toBe('fr')
        expect(resolveLocale('nl-NL')).toBe('nl')
        expect(resolveLocale('pl-PL')).toBe('pl')
        expect(resolveLocale('ES-419')).toBe('es')
        expect(resolveLocale('ur-PK')).toBe('ur')
        expect(resolveLocale('en-US')).toBe('en')
    })

    it('falls back to English for an unknown or missing tag', () => {
        expect(resolveLocale('xx-YY')).toBe('en')
        expect(resolveLocale('')).toBe('en')
        expect(resolveLocale(null)).toBe('en')
        expect(resolveLocale(undefined)).toBe('en')
    })
})

describe('isRtlLocale', () => {
    it('marks Arabic, Persian and Urdu as right to left', () => {
        expect(isRtlLocale('ar')).toBe(true)
        expect(isRtlLocale('fa')).toBe(true)
        expect(isRtlLocale('ur')).toBe(true)
        expect(localeDirection('ar')).toBe('rtl')
        expect(localeDirection('fa')).toBe('rtl')
        expect(localeDirection('ur')).toBe('rtl')
    })

    it('keeps every other language left to right', () => {
        for (const locale of supportedLocales) {
            if (locale === 'ar' || locale === 'fa' || locale === 'ur') continue
            expect(isRtlLocale(locale), locale).toBe(false)
            expect(localeDirection(locale), locale).toBe('ltr')
        }
        expect(isRtlLocale('en')).toBe(false)
    })
})
