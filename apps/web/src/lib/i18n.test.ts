/* cspell:disable */
import { beforeAll, describe, expect, test } from 'bun:test'

import * as m from '../paraglide/messages.js'
import { formatDate, formatDateTime, formatNumber } from './format.js'
import { isLocaleLoaded, loadLocale } from './i18n-store.js'

describe('web localization foundation', () => {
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
    })

    test('keeps the reviewed media copy translated across all 12 locales', () => {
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
    })

    test('deduplicates locale catalog loading and formats dates and numbers by interface locale', async () => {
        const [first, second] = await Promise.all([loadLocale('fr'), loadLocale('fr')])
        expect(first).toBe(second)
        expect(isLocaleLoaded('fr')).toBe(true)
        expect(isLocaleLoaded('en')).toBe(true)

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
        expect(formatDateTime(timestamp, 'UTC', 'de')).toContain('15.12.2027')
        expect(formatNumber(1234.5, 'de')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'en')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'pt')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'nl')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'pl')).toBe('1234,5')
        expect(formatNumber(1234.5, 'ja')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'zh')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'ko')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'id')).toBe('1.234,5')
    })
})
