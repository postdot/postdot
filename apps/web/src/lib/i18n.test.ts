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
    })
    test('compiles English, French, Spanish, German, Italian, and Portuguese catalogs with typed interpolation', () => {
        const englishMenuLabel = String(m.language_menu_label({}, { locale: 'en' }))
        const frenchMenuLabel = String(m.language_menu_label({}, { locale: 'fr' }))
        const spanishMenuLabel = String(m.language_menu_label({}, { locale: 'es' }))
        const germanMenuLabel = String(m.language_menu_label({}, { locale: 'de' }))
        const italianMenuLabel = String(m.language_menu_label({}, { locale: 'it' }))
        const portugueseMenuLabel = String(m.language_menu_label({}, { locale: 'pt' }))

        const frenchLanguage = 'Français'
        const spanishLanguage = 'Español'
        const germanLanguage = 'Deutsch'
        const italianLanguage = 'Italiano'
        const portugueseLanguage = 'Português'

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

        expect(englishMenuLabel).toBe('Language')
        expect(frenchMenuLabel).toBe('Langue')
        expect(spanishMenuLabel).toBe('Idioma')
        expect(germanMenuLabel).toBe('Sprache')
        expect(italianMenuLabel).toBe('Lingua')
        expect(portugueseMenuLabel).toBe('Idioma')

        expect(frenchSwitchLabel).toContain(frenchLanguage)
        expect(spanishSwitchLabel).toContain(spanishLanguage)
        expect(germanSwitchLabel).toContain(germanLanguage)
        expect(italianSwitchLabel).toContain(italianLanguage)
        expect(portugueseSwitchLabel).toContain(portugueseLanguage)
    })

    test('keeps the reviewed media copy translated across all 6 locales', () => {
        const englishUpload = String(m.media_upload({}, { locale: 'en' }))
        const frenchUpload = String(m.media_upload({}, { locale: 'fr' }))
        const spanishUpload = String(m.media_upload({}, { locale: 'es' }))
        const germanUpload = String(m.media_upload({}, { locale: 'de' }))
        const italianUpload = String(m.media_upload({}, { locale: 'it' }))
        const portugueseUpload = String(m.media_upload({}, { locale: 'pt' }))

        expect(englishUpload).toBe('Add media')
        expect(frenchUpload).toBe('Ajouter un média')
        expect(spanishUpload).toBe('Añadir multimedia')
        expect(germanUpload).toBe('Medien hinzufügen')
        expect(italianUpload).toBe('Aggiungi media')
        expect(portugueseUpload).toBe('Adicionar mídia')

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

        expect(spanishUploading).toContain('hero.png')
        expect(germanUploading).toContain('hero.png')
        expect(italianUploading).toContain('hero.png')
        expect(portugueseUploading).toContain('hero.png')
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
        expect(formatDateTime(timestamp, 'UTC', 'de')).toContain('15.12.2027')
        expect(formatNumber(1234.5, 'de')).toBe('1.234,5')
        expect(formatNumber(1234.5, 'en')).toBe('1,234.5')
        expect(formatNumber(1234.5, 'pt')).toBe('1.234,5')
    })
})
