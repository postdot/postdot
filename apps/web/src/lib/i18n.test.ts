import { afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
/* cspell:disable */
import { readFileSync } from 'node:fs'

import * as m from '../paraglide/messages.js'
import { formatDate, formatDateTime, formatNumber } from './format.js'
import { isLocaleLoaded, loadLocale } from './i18n-store.js'
import { isRtlLocale, localeDir } from './locale-direction.js'

describe('web localization foundation', () => {
    afterEach(() => void setSystemTime())

    beforeAll(async () => {
        await loadLocale('fr')
        await loadLocale('es')
        await loadLocale('de')
        await loadLocale('it')
        await loadLocale('pt')
        await loadLocale('nl')
        await loadLocale('pl')
        await loadLocale('ja')
        await loadLocale('zh')
        await loadLocale('ko')
        await loadLocale('id')
        await loadLocale('ru')
        await loadLocale('tr')
        await loadLocale('vi')
        await loadLocale('th')
        await loadLocale('hi')
        await loadLocale('pt-pt')
        await loadLocale('ar')
        await loadLocale('fa')
        await loadLocale('ur')
    })
    test('compiles every shipped catalog with typed interpolation', () => {
        const englishMenuLabel = String(m.language_menu_label({}, { locale: 'en' }))
        const frenchMenuLabel = String(m.language_menu_label({}, { locale: 'fr' }))
        const spanishMenuLabel = String(m.language_menu_label({}, { locale: 'es' }))
        const germanMenuLabel = String(m.language_menu_label({}, { locale: 'de' }))
        const italianMenuLabel = String(m.language_menu_label({}, { locale: 'it' }))
        const portugueseMenuLabel = String(m.language_menu_label({}, { locale: 'pt' }))
        const dutchMenuLabel = String(m.language_menu_label({}, { locale: 'nl' }))
        const polishMenuLabel = String(m.language_menu_label({}, { locale: 'pl' }))
        const japaneseMenuLabel = String(m.language_menu_label({}, { locale: 'ja' }))
        const chineseMenuLabel = String(m.language_menu_label({}, { locale: 'zh' }))
        const koreanMenuLabel = String(m.language_menu_label({}, { locale: 'ko' }))
        const indonesianMenuLabel = String(m.language_menu_label({}, { locale: 'id' }))
        const russianMenuLabel = String(m.language_menu_label({}, { locale: 'ru' }))
        const turkishMenuLabel = String(m.language_menu_label({}, { locale: 'tr' }))
        const vietnameseMenuLabel = String(m.language_menu_label({}, { locale: 'vi' }))
        const thaiMenuLabel = String(m.language_menu_label({}, { locale: 'th' }))
        const hindiMenuLabel = String(m.language_menu_label({}, { locale: 'hi' }))
        const europeanPortugueseMenuLabel = String(m.language_menu_label({}, { locale: 'pt-pt' }))
        const arabicMenuLabel = String(m.language_menu_label({}, { locale: 'ar' }))
        const persianMenuLabel = String(m.language_menu_label({}, { locale: 'fa' }))
        const urduMenuLabel = String(m.language_menu_label({}, { locale: 'ur' }))

        const frenchLanguage = 'Français'
        const spanishLanguage = 'Español'
        const germanLanguage = 'Deutsch'
        const italianLanguage = 'Italiano'
        const portugueseLanguage = 'Português'
        const dutchLanguage = 'Nederlands'
        const polishLanguage = 'Polski'
        const japaneseLanguage = '日本語'
        const chineseLanguage = '简体中文'
        const koreanLanguage = '한국어'
        const indonesianLanguage = 'Bahasa Indonesia'
        const russianLanguage = 'Русский'
        const turkishLanguage = 'Türkçe'
        const vietnameseLanguage = 'Tiếng Việt'
        const thaiLanguage = 'ไทย'
        const hindiLanguage = 'हिन्दी'
        const europeanPortugueseLanguage = 'Português (Portugal)'
        const arabicLanguage = 'العربية'
        const persianLanguage = 'فارسی'
        const urduLanguage = 'اردو'

        const frenchSwitchLabel = String(
            m.language_switch_to({ language: frenchLanguage }, { locale: 'fr' })
        )
        const spanishSwitchLabel = String(
            m.language_switch_to({ language: spanishLanguage }, { locale: 'es' })
        )
        const germanSwitchLabel = String(
            m.language_switch_to({ language: germanLanguage }, { locale: 'de' })
        )
        const italianSwitchLabel = String(
            m.language_switch_to({ language: italianLanguage }, { locale: 'it' })
        )
        const portugueseSwitchLabel = String(
            m.language_switch_to({ language: portugueseLanguage }, { locale: 'pt' })
        )
        const dutchSwitchLabel = String(
            m.language_switch_to({ language: dutchLanguage }, { locale: 'nl' })
        )
        const polishSwitchLabel = String(
            m.language_switch_to({ language: polishLanguage }, { locale: 'pl' })
        )
        const japaneseSwitchLabel = String(
            m.language_switch_to({ language: japaneseLanguage }, { locale: 'ja' })
        )
        const chineseSwitchLabel = String(
            m.language_switch_to({ language: chineseLanguage }, { locale: 'zh' })
        )
        const koreanSwitchLabel = String(
            m.language_switch_to({ language: koreanLanguage }, { locale: 'ko' })
        )
        const indonesianSwitchLabel = String(
            m.language_switch_to({ language: indonesianLanguage }, { locale: 'id' })
        )
        const russianSwitchLabel = String(
            m.language_switch_to({ language: russianLanguage }, { locale: 'ru' })
        )
        const turkishSwitchLabel = String(
            m.language_switch_to({ language: turkishLanguage }, { locale: 'tr' })
        )
        const vietnameseSwitchLabel = String(
            m.language_switch_to({ language: vietnameseLanguage }, { locale: 'vi' })
        )
        const thaiSwitchLabel = String(
            m.language_switch_to({ language: thaiLanguage }, { locale: 'th' })
        )
        const hindiSwitchLabel = String(
            m.language_switch_to({ language: hindiLanguage }, { locale: 'hi' })
        )
        const europeanPortugueseSwitchLabel = String(
            m.language_switch_to({ language: europeanPortugueseLanguage }, { locale: 'pt-pt' })
        )
        const arabicSwitchLabel = String(
            m.language_switch_to({ language: arabicLanguage }, { locale: 'ar' })
        )
        const persianSwitchLabel = String(
            m.language_switch_to({ language: persianLanguage }, { locale: 'fa' })
        )
        const urduSwitchLabel = String(
            m.language_switch_to({ language: urduLanguage }, { locale: 'ur' })
        )

        expect(englishMenuLabel).toBe('Language')
        expect(frenchMenuLabel).toBe('Langue')
        expect(spanishMenuLabel).toBe('Idioma')
        expect(germanMenuLabel).toBe('Sprache')
        expect(italianMenuLabel).toBe('Lingua')
        expect(portugueseMenuLabel).toBe('Idioma')
        expect(dutchMenuLabel).toBe('Taal')
        expect(polishMenuLabel).toBe('Język')
        expect(japaneseMenuLabel).toBe('言語')
        expect(chineseMenuLabel).toBe('语言')
        expect(koreanMenuLabel).toBe('언어')
        expect(indonesianMenuLabel).toBe('Bahasa')
        expect(russianMenuLabel).toBe('Язык')
        expect(turkishMenuLabel).toBe('Dil')
        expect(vietnameseMenuLabel).toBe('Ngôn ngữ')
        expect(thaiMenuLabel).toBe('ภาษา')
        expect(hindiMenuLabel).toBe('भाषा')
        expect(europeanPortugueseMenuLabel).toBe('Idioma')
        expect(arabicMenuLabel).toBe('اللغة')
        expect(persianMenuLabel).toBe('زبان')
        expect(urduMenuLabel).toBe('زبان')

        expect(frenchSwitchLabel).toContain(frenchLanguage)
        expect(spanishSwitchLabel).toContain(spanishLanguage)
        expect(germanSwitchLabel).toContain(germanLanguage)
        expect(italianSwitchLabel).toContain(italianLanguage)
        expect(portugueseSwitchLabel).toContain(portugueseLanguage)
        expect(dutchSwitchLabel).toContain(dutchLanguage)
        expect(polishSwitchLabel).toContain(polishLanguage)
        expect(japaneseSwitchLabel).toContain(japaneseLanguage)
        expect(chineseSwitchLabel).toContain(chineseLanguage)
        expect(koreanSwitchLabel).toContain(koreanLanguage)
        expect(indonesianSwitchLabel).toContain(indonesianLanguage)
        expect(russianSwitchLabel).toContain(russianLanguage)
        expect(turkishSwitchLabel).toContain(turkishLanguage)
        expect(vietnameseSwitchLabel).toContain(vietnameseLanguage)
        expect(thaiSwitchLabel).toContain(thaiLanguage)
        expect(hindiSwitchLabel).toContain(hindiLanguage)
        expect(europeanPortugueseSwitchLabel).toContain(europeanPortugueseLanguage)
        expect(arabicSwitchLabel).toContain(arabicLanguage)
        expect(persianSwitchLabel).toContain(persianLanguage)
        expect(urduSwitchLabel).toContain(urduLanguage)
    })

    test('keeps the reviewed media copy translated across all 21 locales', () => {
        const englishUpload = String(m.media_upload({}, { locale: 'en' }))
        const frenchUpload = String(m.media_upload({}, { locale: 'fr' }))
        const spanishUpload = String(m.media_upload({}, { locale: 'es' }))
        const germanUpload = String(m.media_upload({}, { locale: 'de' }))
        const italianUpload = String(m.media_upload({}, { locale: 'it' }))
        const portugueseUpload = String(m.media_upload({}, { locale: 'pt' }))
        const dutchUpload = String(m.media_upload({}, { locale: 'nl' }))
        const polishUpload = String(m.media_upload({}, { locale: 'pl' }))
        const japaneseUpload = String(m.media_upload({}, { locale: 'ja' }))
        const chineseUpload = String(m.media_upload({}, { locale: 'zh' }))
        const koreanUpload = String(m.media_upload({}, { locale: 'ko' }))
        const indonesianUpload = String(m.media_upload({}, { locale: 'id' }))
        const russianUpload = String(m.media_upload({}, { locale: 'ru' }))
        const turkishUpload = String(m.media_upload({}, { locale: 'tr' }))
        const vietnameseUpload = String(m.media_upload({}, { locale: 'vi' }))
        const thaiUpload = String(m.media_upload({}, { locale: 'th' }))
        const hindiUpload = String(m.media_upload({}, { locale: 'hi' }))
        const europeanPortugueseUpload = String(m.media_upload({}, { locale: 'pt-pt' }))
        const arabicUpload = String(m.media_upload({}, { locale: 'ar' }))
        const persianUpload = String(m.media_upload({}, { locale: 'fa' }))
        const urduUpload = String(m.media_upload({}, { locale: 'ur' }))

        expect(englishUpload).toBe('Add media')
        expect(frenchUpload).toBe('Ajouter un média')
        expect(spanishUpload).toBe('Añadir multimedia')
        expect(germanUpload).toBe('Medien hinzufügen')
        expect(italianUpload).toBe('Aggiungi media')
        expect(portugueseUpload).toBe('Adicionar mídia')
        expect(dutchUpload).toBe('Media toevoegen')
        expect(polishUpload).toBe('Dodaj media')
        expect(japaneseUpload).toBe('メディアを追加')
        expect(chineseUpload).toBe('添加媒体')
        expect(koreanUpload).toBe('미디어 추가')
        expect(indonesianUpload).toBe('Tambah media')
        expect(russianUpload).toBe('Добавить медиа')
        expect(turkishUpload).toBe('Medya ekle')
        expect(vietnameseUpload).toBe('Thêm phương tiện')
        expect(thaiUpload).toBe('เพิ่มสื่อ')
        expect(hindiUpload).toBe('मीडिया जोड़ें')
        expect(europeanPortugueseUpload).toBe('Adicionar multimédia')
        expect(arabicUpload).toBe('إضافة وسائط')
        expect(persianUpload).toBe('افزودن رسانه')
        expect(urduUpload).toBe('میڈیا شامل کریں')

        const spanishUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'es' })
        )
        const germanUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'de' })
        )
        const italianUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'it' })
        )
        const portugueseUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'pt' })
        )
        const dutchUploading = String(m.media_uploading({ filename: 'hero.png' }, { locale: 'nl' }))
        const polishUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'pl' })
        )
        const japaneseUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'ja' })
        )
        const chineseUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'zh' })
        )
        const koreanUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'ko' })
        )
        const indonesianUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'id' })
        )
        const russianUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'ru' })
        )
        const turkishUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'tr' })
        )
        const vietnameseUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'vi' })
        )
        const thaiUploading = String(m.media_uploading({ filename: 'hero.png' }, { locale: 'th' }))
        const hindiUploading = String(m.media_uploading({ filename: 'hero.png' }, { locale: 'hi' }))
        const europeanPortugueseUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'pt-pt' })
        )
        const arabicUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'ar' })
        )
        const persianUploading = String(
            m.media_uploading({ filename: 'hero.png' }, { locale: 'fa' })
        )
        const urduUploading = String(m.media_uploading({ filename: 'hero.png' }, { locale: 'ur' }))

        expect(spanishUploading).toContain('hero.png')
        expect(germanUploading).toContain('hero.png')
        expect(italianUploading).toContain('hero.png')
        expect(portugueseUploading).toContain('hero.png')
        expect(dutchUploading).toContain('hero.png')
        expect(polishUploading).toContain('hero.png')
        expect(japaneseUploading).toContain('hero.png')
        expect(chineseUploading).toContain('hero.png')
        expect(koreanUploading).toContain('hero.png')
        expect(indonesianUploading).toContain('hero.png')
        expect(russianUploading).toContain('hero.png')
        expect(turkishUploading).toContain('hero.png')
        expect(vietnameseUploading).toContain('hero.png')
        expect(thaiUploading).toContain('hero.png')
        expect(hindiUploading).toContain('hero.png')
        expect(europeanPortugueseUploading).toContain('hero.png')
        expect(arabicUploading).toContain('hero.png')
        expect(persianUploading).toContain('hero.png')
        expect(urduUploading).toContain('hero.png')
    })

    test('deduplicates locale catalog loading and formats dates and numbers by interface locale', async () => {
        const [first, second] = await Promise.all([loadLocale('fr'), loadLocale('fr')])
        expect(first).toBe(second)
        expect(isLocaleLoaded('fr')).toBe(true)
        expect(isLocaleLoaded('en')).toBe(true)

        // Another year than the current one is written out.
        setSystemTime(Date.UTC(2026, 11, 15))
        const timestamp = Date.UTC(2027, 11, 15, 14, 30)
        expect(formatDate(timestamp, 'UTC', 'fr')).toContain('déc.')
        expect(formatDate(timestamp, 'UTC', 'en')).toContain('Dec')
        expect(formatDate(timestamp, 'UTC', 'pt')).toContain('dez')
        expect(formatDate(timestamp, 'UTC', 'nl')).toContain('dec')
        expect(formatDate(timestamp, 'UTC', 'pl')).toContain('gru')
        // Japanese, Chinese and Korean put the year first; Indonesian names the month.
        expect(formatDate(timestamp, 'UTC', 'ja')).toContain('2027')
        expect(formatDate(timestamp, 'UTC', 'zh')).toContain('2027年')
        expect(formatDate(timestamp, 'UTC', 'ko')).toContain('2027')
        expect(formatDate(timestamp, 'UTC', 'id')).toContain('Des')
        expect(formatDate(timestamp, 'UTC', 'ru')).toContain('дек')
        expect(formatDate(timestamp, 'UTC', 'tr')).toContain('Ara')
        expect(formatDate(timestamp, 'UTC', 'vi')).toContain('thg 12')
        expect(formatDate(timestamp, 'UTC', 'th')).toContain('ธ.ค.')
        expect(formatDate(timestamp, 'UTC', 'hi')).toContain('दिस')
        // Thai renders the Buddhist year, so 2027 becomes 2570.
        expect(formatDateTime(timestamp, 'UTC', 'th')).toContain('2570')
        expect(formatDateTime(timestamp, 'UTC', 'ru')).toContain('14:30')
        expect(formatDateTime(timestamp, 'UTC', 'de')).toContain('15. Dez. 2027')
        expect(formatNumber(1234.5, 'de')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'en')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'pt')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'nl')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'pl')).toBe('1234,5')
        expect(formatNumber(1234.5, 'ja')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'zh')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'ko')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'id')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'tr')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'vi')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'th')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'hi')).toBe('1,234.5')
        // Russian groups thousands with a non-breaking space.
        expect(formatNumber(1234.5, 'ru')).toBe('1\u00a0234,5')
        // European Portuguese prints a numeric date and groups thousands only from four digits.
        expect(formatDate(timestamp, 'UTC', 'pt-pt')).toBe('15/12/2027')
        expect(formatNumber(1234.5, 'pt-pt')).toBe('1234,5')
        // Arabic uses Arabic-Indic digits and names the afternoon in Arabic.
        expect(formatDate(timestamp, 'UTC', 'ar')).toContain('٢٠٢٧')
        expect(formatDateTime(timestamp, 'UTC', 'ar')).toContain('م')
        // Persian uses the Persian calendar, Persian digits and the Arabic decimal separator.
        expect(formatDate(timestamp, 'UTC', 'fa')).toContain('۱۴۰۶')
        expect(formatNumber(1234.5, 'fa')).toContain('٫')
        // Urdu names the month.
        expect(formatDate(timestamp, 'UTC', 'ur')).toContain('دسمبر')
    })

    test('declares every CLDR plural category the locale can select', () => {
        // The compiled runtime selects a category with Intl.PluralRules and
        // returns the message id when the branch is missing, so a catalog
        // entry must declare every category its locale selects. Reading the
        // catalogs directly keeps the guard independent of the compiler.
        const messagesDirectory = new URL('../../messages/', import.meta.url)
        const settings = JSON.parse(
            readFileSync(new URL('../../project.inlang/settings.json', import.meta.url), 'utf8')
        ) as { locales: string[] }
        const violations: string[] = []
        for (const locale of settings.locales) {
            const catalog = JSON.parse(
                readFileSync(new URL(`${locale}.json`, messagesDirectory), 'utf8')
            ) as Record<string, unknown>
            const required = new Intl.PluralRules(locale).resolvedOptions().pluralCategories
            for (const [key, value] of Object.entries(catalog)) {
                if (!Array.isArray(value) || value.length !== 1) continue
                const entry = value[0] as { match?: Record<string, string> } | undefined
                if (entry === null || typeof entry !== 'object' || entry.match === undefined) {
                    continue
                }
                const declared = Object.keys(entry.match).map(name =>
                    name.slice(name.indexOf('=') + 1)
                )
                const missing = required.filter(category => !declared.includes(category))
                if (missing.length > 0) {
                    violations.push(`${locale}:${key} lacks ${missing.join(', ')}`)
                }
            }
        }
        expect(violations).toEqual([])
    })

    test('renders Arabic counts in every plural category instead of the message id', () => {
        for (const count of [0, 1, 2, 3, 11, 100]) {
            const rendered = String(m.project_tags_post_count({ count }, { locale: 'ar' }))
            expect(rendered).not.toBe('project_tags_post_count')
            expect(rendered).toContain('منشور')
        }
        expect(String(m.common_unread_count({ count: 3 }, { locale: 'ar' }))).not.toBe(
            'common_unread_count'
        )
        expect(String(m.common_scheduled_count({ count: 11 }, { locale: 'ar' }))).not.toBe(
            'common_scheduled_count'
        )
        expect(String(m.common_channel_count({ count: 100 }, { locale: 'ar' }))).not.toBe(
            'common_channel_count'
        )
    })

    test('marks the right-to-left Studio catalogs and leaves the others left to right', () => {
        expect(localeDir('ar')).toBe('rtl')
        expect(localeDir('fa')).toBe('rtl')
        expect(localeDir('ur')).toBe('rtl')
        expect(localeDir('pt-pt')).toBe('ltr')
        expect(localeDir('en')).toBe('ltr')
        expect(isRtlLocale('ar')).toBe(true)
        expect(isRtlLocale('pt-pt')).toBe(false)
        expect(isRtlLocale('he')).toBe(false)
    })
})

/**
 * QA 0.8.0 P6: the strip and the project list named "scheduled" in the masculine while the
 * counted noun is feminine, and they put the state before the number. Arabic agrees the word
 * with the count — مجدولة for 11 and up, مجدولات for three to ten, مجدولتان for two — and reads
 * the number first.
 */
describe('Arabic count and state agreement', () => {
    beforeAll(async () => {
        await loadLocale('ar')
    })

    test('a scheduled count agrees with the count it names', () => {
        const scheduled = (count: number) =>
            String(m.overview_status_scheduled({ count }, { locale: 'ar' }))

        expect(scheduled(1)).toBe('مجدولة')
        expect(scheduled(2)).toBe('مجدولتان')
        expect(scheduled(3)).toBe('مجدولات')
        expect(scheduled(22)).toBe('مجدولة')
        expect(scheduled(100)).toBe('مجدولة')
    })

    test('work with no time yet names what it counts', () => {
        const unscheduled = (count: number) =>
            String(m.overview_status_unscheduled({ count }, { locale: 'ar' }))

        expect(unscheduled(1)).toBe('منشور بلا وقت بعد')
        expect(unscheduled(2)).toBe('منشوران بلا وقت بعد')
        expect(unscheduled(4)).toBe('منشورات بلا وقت بعد')
        expect(unscheduled(22)).toBe('منشورًا بلا وقت بعد')
    })

    test('a failed count agrees too', () => {
        const failed = (count: number) =>
            String(m.overview_status_failed({ count }, { locale: 'ar' }))

        expect(failed(2)).toBe('فاشلتان')
        expect(failed(3)).toBe('فاشلات')
        expect(failed(22)).toBe('فاشلة')
    })

    test('the workspace project list uses the same feminine word', () => {
        // One concept, one word in a locale (ADR-103 §1): the strip and the list cannot
        // disagree about "scheduled".
        expect(String(m.common_scheduled_count({ count: 22 }, { locale: 'ar' }))).toContain(
            'مجدولة'
        )
        expect(String(m.common_scheduled_count({ count: 3 }, { locale: 'ar' }))).toContain('مجدولات')
        expect(String(m.common_scheduled_count({ count: 2 }, { locale: 'ar' }))).toContain(
            'مجدولتان'
        )
    })

    test('a language that does not inflect the state keeps its one word', () => {
        expect(String(m.overview_status_scheduled({ count: 22 }, { locale: 'fr' }))).toBe(
            'Programmées'
        )
    })

    test('a state word beside a publication agrees in the feminine', () => {
        // #560 set the mobile catalog to the feminine forms; Studio must agree with it.
        // The assertion pins the agreement, not the copy: adjectives carry the feminine
        // ta marbuta ending, and the verb forms carry the feminine ta (suffix for the
        // past, prefix for the present), where the masculine used lam or ya.
        const adjectives = [
            m.publication_state_queued,
            m.publication_state_ready,
            m.publication_state_published,
            m.publication_state_cancelled,
            m.publication_unscheduled,
        ]
        for (const state of adjectives) {
            expect(String(state({}, { locale: 'ar' })).endsWith('ة')).toBe(true)
        }
        expect(String(m.publication_state_failed({}, { locale: 'ar' })).endsWith('ت')).toBe(true)
        expect(String(m.publication_state_needs_review({}, { locale: 'ar' })).startsWith('ت')).toBe(
            true
        )
    })
})
