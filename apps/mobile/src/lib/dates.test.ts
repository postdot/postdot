// Zone labels are asserted as each locale spells them, so their words are allowed
// to be non-English.
// cspell:ignore heure tijd
import { describe, expect, it } from 'bun:test'

import {
    civilFromPickerDate,
    civilFromTimestamp,
    civilFromWebInput,
    formatCivilDate,
    formatCivilTime,
    formatDateTime,
    formatDay,
    formatLocaleNumber,
    formatMonth,
    formatRecurrenceDateTime,
    formatScheduledDateTime,
    formatZoneTime,
    localeTag,
    numberingSystemForLocale,
    parseDateTimeInput,
    pickerDateFromCivil,
    projectZoneSuffix,
    timestampFromCivil,
    toDateTimeInputValue,
    weekdayLabels,
} from './dates'
import { supportedLocales } from './i18n'

const newYork = 'America/New_York'

describe('localeTag', () => {
    it('maps every locale to the BCP 47 tag Intl expects', () => {
        /* cspell:disable */
        const expected: Record<string, string> = {
            en: 'en',
            fr: 'fr-FR',
            de: 'de-DE',
            es: 'es-ES',
            it: 'it-IT',
            pt: 'pt-BR',
            'pt-pt': 'pt-PT',
            nl: 'nl-NL',
            pl: 'pl-PL',
            ja: 'ja-JP',
            zh: 'zh-CN',
            ko: 'ko-KR',
            id: 'id-ID',
            ru: 'ru-RU',
            tr: 'tr-TR',
            vi: 'vi-VN',
            th: 'th-TH',
            hi: 'hi-IN',
            ar: 'ar',
            fa: 'fa-IR',
            ur: 'ur-PK',
        }
        /* cspell:enable */
        for (const locale of supportedLocales) {
            expect(localeTag(locale)).toBe(expected[locale])
        }
    })
})

describe('localized date labels', () => {
    it('formats days, months and weekdays in every language', () => {
        const winter = Date.UTC(2026, 0, 15, 12)
        for (const locale of supportedLocales) {
            expect(formatDay(locale, winter, 'Europe/Paris').length, locale).toBeGreaterThan(0)
            expect(formatMonth(locale, 2026, 0).length, locale).toBeGreaterThan(0)
            expect(weekdayLabels(locale, 'UTC').length, locale).toBe(7)
        }
        // Thai and Persian read their own calendars, so only the Gregorian
        // locales carry the plain year.
        expect(formatMonth('en', 2026, 0)).toContain('2026')
    })

    it('keeps European and Brazilian Portuguese apart', () => {
        expect(localeTag('pt-pt')).toBe('pt-PT')
        expect(localeTag('pt')).toBe('pt-BR')
    })
})

describe('parseDateTimeInput', () => {
    it('parses the space-separated compose format in the project zone', () => {
        const parsed = parseDateTimeInput('2026-06-15 09:30', newYork)
        expect(typeof parsed).toBe('number')
        if (typeof parsed !== 'number') return
        expect(toDateTimeInputValue(parsed, newYork)).toBe('2026-06-15 09:30')
    })
    it('keeps DST gaps and overlaps distinct from invalid input', () => {
        expect(parseDateTimeInput('2026-03-08 02:30', newYork)).toBe('nonexistent')
        expect(parseDateTimeInput('2026-11-01 01:30', newYork)).toBe('ambiguous')
        expect(parseDateTimeInput('2026-13-01 09:30', newYork)).toBe('invalid')
        expect(parseDateTimeInput('garbage', newYork)).toBe('invalid')
    })
})

describe('civilFromTimestamp', () => {
    it('reads wall-clock parts in the given zone for picker seeding', () => {
        const winter = Date.UTC(2026, 0, 15, 8, 30)
        expect(civilFromTimestamp(winter, 'Europe/Paris')).toEqual({
            year: 2026,
            month: 1,
            day: 15,
            hour: 9,
            minute: 30,
        })
        expect(civilFromTimestamp(winter, 'UTC')).toEqual({
            year: 2026,
            month: 1,
            day: 15,
            hour: 8,
            minute: 30,
        })
    })
})

describe('reschedule picker conversion', () => {
    const civil = { year: 2026, month: 6, day: 15, hour: 9, minute: 30 }
    it('round-trips wall-clock parts through the UTC-anchored picker date', () => {
        expect(civilFromPickerDate(pickerDateFromCivil(civil))).toEqual(civil)
        const gap = { year: 2026, month: 3, day: 8, hour: 2, minute: 30 }
        expect(civilFromPickerDate(pickerDateFromCivil(gap))).toEqual(gap)
    })
    it('converts wall-clock parts to the project-zone instant for reschedule', () => {
        const parsed = timestampFromCivil(civil, newYork)
        expect(typeof parsed).toBe('number')
        if (typeof parsed !== 'number') return
        expect(toDateTimeInputValue(parsed, newYork)).toBe('2026-06-15 09:30')
        expect(timestampFromCivil({ ...civil, month: 3, day: 8, hour: 2 }, newYork)).toBe(
            'nonexistent'
        )
        expect(timestampFromCivil({ ...civil, month: 11, day: 1, hour: 1 }, newYork)).toBe(
            'ambiguous'
        )
    })
    it('keeps the current parts when the web picker input is empty', () => {
        expect(civilFromWebInput('', '', civil)).toEqual(civil)
        expect(civilFromWebInput('2026-03-08', '', civil)).toEqual({ ...civil, month: 3, day: 8 })
        expect(civilFromWebInput('', '14:05', civil)).toEqual({ ...civil, hour: 14, minute: 5 })
        expect(civilFromWebInput('garbage', 'nope', civil)).toEqual(civil)
    })
    it('formats picker values in the project zone with its suffix when offsets differ', () => {
        const winter = { year: 2026, month: 1, day: 15, hour: 9, minute: 30 }
        expect(formatCivilDate('en', winter, 'Europe/Paris', 'UTC')).toContain('2026')
        expect(formatCivilTime('en', winter, 'Europe/Paris', 'UTC')).toContain('09:30')
        expect(formatCivilTime('en', winter, 'Europe/Paris', 'UTC')).toContain('Paris time')
        expect(formatCivilTime('en', winter, 'Europe/Paris', 'Europe/Berlin')).not.toContain('time')
    })
})

describe('projectZoneSuffix', () => {
    const winter = Date.UTC(2026, 0, 15, 12)
    it('labels the project zone as city time when its offset differs from the viewer zone', () => {
        expect(projectZoneSuffix('en', winter, 'Europe/Paris', 'UTC')).toBe(', Paris time')
        expect(projectZoneSuffix('en', winter, 'America/New_York', 'UTC')).toBe(', New York time')
        expect(projectZoneSuffix('de', winter, 'Europe/Paris', 'UTC')).toBe(', Zeit in Paris')
        expect(formatScheduledDateTime('en', winter, 'Europe/Paris', 'UTC')).toContain('Paris time')
    })
    it('drops the preposition a city keeps when the zone is an abbreviation', () => {
        expect(projectZoneSuffix('fr', winter, 'Europe/Paris', 'UTC')).toBe(', heure de Paris')
        expect(projectZoneSuffix('fr', winter, 'UTC', 'Europe/Paris')).toBe(', heure UTC')
        expect(projectZoneSuffix('es', winter, 'UTC', 'Europe/Paris')).toBe(', hora UTC')
        expect(projectZoneSuffix('it', winter, 'Europe/Paris', 'UTC')).toBe(', ora di Paris')
        expect(projectZoneSuffix('nl', winter, 'UTC', 'Europe/Paris')).toBe(', UTC-tijd')
    })
    it('stays unlabelled for the same zone and for equal offsets under another name', () => {
        expect(projectZoneSuffix('en', winter, 'Europe/Paris', 'Europe/Paris')).toBe('')
        expect(projectZoneSuffix('en', winter, 'Europe/Paris', 'Europe/Berlin')).toBe('')
    })
    it('joins Arabic-script locales with their own comma', () => {
        for (const locale of ['ar', 'fa', 'ur'] as const) {
            const suffix = projectZoneSuffix(locale, winter, 'Europe/Paris', 'UTC')
            expect(suffix.startsWith('، ')).toBe(true)
            expect(suffix).toContain('Paris')
            expect(suffix).not.toContain(', ')
        }
    })
})

describe('formatLocaleNumber', () => {
    it('formats counts in the locale digits', () => {
        expect(formatLocaleNumber('en', 200)).toBe('200')
        expect(formatLocaleNumber('fa', 200)).toBe('۲۰۰')
        expect(formatLocaleNumber('fa', 16)).toBe('۱۶')
        // Arabic pins Arabic-Indic digits as Studio does; a bare `ar` tag
        // resolves to Latin digits on engines whose default numbering for
        // Arabic is Latin, which split Arabic counts from Persian ones.
        expect(formatLocaleNumber('ar', 200)).toBe('٢٠٠')
        expect(formatLocaleNumber('ar', 16)).toBe('١٦')
        expect(formatLocaleNumber('ur', 16)).toBe('16')
    })

    it('pins the same numbering system for dates and counts', () => {
        expect(numberingSystemForLocale('ar')).toBe('arab')
        expect(numberingSystemForLocale('fa')).toBe('arabext')
        expect(numberingSystemForLocale('ur')).toBe('latn')
        expect(numberingSystemForLocale('en')).toBe('latn')
        expect(formatDateTime('ar', Date.UTC(2026, 11, 7, 12, 30), 'UTC')).toContain('١٢')
        expect(formatRecurrenceDateTime('ar', Date.UTC(2026, 11, 7, 12, 30), 'UTC')).toContain('١٢')
        expect(formatRecurrenceDateTime('fa', Date.UTC(2026, 11, 7, 12, 30), 'UTC')).toContain('۱۲')
        expect(formatZoneTime('ar', Date.UTC(2026, 11, 7, 12, 30), 'UTC')).toContain('١٢')
        expect(formatZoneTime('fa', Date.UTC(2026, 11, 7, 12, 30), 'UTC')).toContain('۱۲')
    })
})
