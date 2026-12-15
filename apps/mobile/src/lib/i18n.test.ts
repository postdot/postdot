import { describe, expect, it } from 'bun:test'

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
            // that mirrors English is a copy, not a translation.
            expect(
                unchanged.length,
                `${locale}: ${unchanged.map(([key]) => key).join(',')}`
            ).toBeLessThanOrEqual(10)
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

    it('reuse the Studio wording for the catalogs Studio already ships', () => {
        /* cspell:disable */
        const expected: Record<MobileLocale, readonly [string, string, string]> = {
            en: ['Queue', 'Cancel', 'Approve & schedule'],
            fr: ['File d’attente', 'Annuler', 'Approuver et planifier'],
            de: ['Warteschlange', 'Abbrechen', 'Genehmigen & planen'],
            es: ['Cola', 'Cancelar', 'Aprobar y programar'],
            it: ['Coda', 'Annulla', 'Approva e programma'],
            pt: ['Fila', 'Cancelar', 'Aprovar e agendar'],
            'pt-pt': ['Fila', 'Cancelar', 'Aprovar e agendar'],
            nl: ['Wachtrij', 'Annuleren', 'Goedkeuren en plannen'],
            pl: ['Kolejka', 'Anuluj', 'Zatwierdź i zaplanuj'],
            ja: ['キュー', 'キャンセル', '承認して予約'],
            zh: ['队列', '取消', '批准并排期'],
            ko: ['대기열', '취소', '승인 후 예약'],
            id: ['Antrean', 'Batal', 'Setujui dan jadwalkan'],
            ru: ['Очередь', 'Отмена', 'Одобрить и запланировать'],
            tr: ['Kuyruk', 'İptal', 'Onayla ve zamanla'],
            vi: ['Hàng đợi', 'Hủy', 'Phê duyệt và lên lịch'],
            th: ['คิว', 'ยกเลิก', 'อนุมัติและตั้งเวลา'],
            hi: ['क्यू', 'रद्द करें', 'मंज़ूर करें और शेड्यूल करें'],
            ar: ['قائمة الانتظار', 'إلغاء', 'موافقة وجدولة'],
            fa: ['صف', 'انصراف', 'تایید و زمان‌بندی'],
            ur: ['قطار', 'منسوخ کریں', 'منظور کریں اور شیڈول کریں'],
        }
        /* cspell:enable */
        for (const locale of supportedLocales) {
            const [queue, cancel, approve] = expected[locale]
            expect(translate(locale, 'queue_title')).toBe(queue)
            expect(translate(locale, 'common_cancel')).toBe(cancel)
            expect(translate(locale, 'approval_requests_approve')).toBe(approve)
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
