// The tables below hold the labels the product prints, spelled as each locale
// spells them, so their zone words are allowed to be non-English.
// cspell:ignore centrale heure tijd Parigi Mitteleuropäische أوروبا توقيت ديسمبر بتوقيت
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { format } from 'date-fns'
import { ar, enUS } from 'date-fns/locale'

import * as m from '@/paraglide/messages.js'
import { getLocale, overwriteGetLocale } from '@/paraglide/runtime.js'

import {
    formatProjectDateTime,
    formatViewerDateTime,
    parseClockTime,
    projectZoneName,
} from './date-time'
import {
    addCivilMonths,
    calendarForLocale,
    civilMonthCursor,
    civilMonthLength,
    civilMonthStart,
    clockHourStyle,
    formatBytes,
    formatDate,
    formatDateTime,
    formatInstant,
    formatMonthTitle,
    formatNumber,
    formatTime,
    formatYear,
    getCivilCalendarParts,
    isZoneAbbreviation,
    localizeDigits,
    numberingSystemForLocale,
    zoneLabel,
    zonePlace,
} from './format'
import { loadLocale } from './i18n-store.js'
import { parseLocalizedNumber } from './localized-number'
import { formatMessageNumber } from './message-number'

const latin = '0123456789'
const arabicIndic = '٠١٢٣٤٥٦٧٨٩'
const extendedArabicIndic = '۰۱۲۳۴۵۶۷۸۹'

function digitsOf(text: string): string {
    return (text.match(/\p{Nd}/gu) ?? []).join('')
}

function expectDigitsFrom(text: string, system: string) {
    const digits = digitsOf(text)
    expect(digits.length).toBeGreaterThan(0)
    for (const digit of digits) expect(system).toContain(digit)
    return digits
}

describe('one numeral system per locale', () => {
    test('counts render in the locale digits', () => {
        expect(digitsOf(formatNumber(1_234_567, 'ar'))).toBe('١٢٣٤٥٦٧')
        expect(digitsOf(formatNumber(1_234_567, 'fa'))).toBe('۱۲۳۴۵۶۷')
        expect(digitsOf(formatNumber(1_234_567, 'ur'))).toBe('1234567')
        expect(digitsOf(formatNumber(1_234_567, 'en'))).toBe('1234567')
        expect(digitsOf(formatNumber(1_234_567, 'fr'))).toBe('1234567')
    })

    test('the numbering system is pinned once per locale, not left to the engine', () => {
        expect(numberingSystemForLocale('ar')).toBe('arab')
        expect(numberingSystemForLocale('ar-SA')).toBe('arab')
        expect(numberingSystemForLocale('fa')).toBe('arabext')
        expect(numberingSystemForLocale('fa-IR')).toBe('arabext')
        expect(numberingSystemForLocale('ur')).toBe('latn')
        expect(numberingSystemForLocale('ur-PK')).toBe('latn')
        expect(numberingSystemForLocale('en')).toBe('latn')
        expect(numberingSystemForLocale('fr')).toBe('latn')
    })

    test('dates and times use the same digits as counts', () => {
        const timestamp = Date.UTC(2035, 2, 14, 8, 30)
        const arabic = formatDateTime(timestamp, 'UTC', 'ar')
        expectDigitsFrom(arabic, arabicIndic)
        expect(arabic).toContain('١٤')
        expect(arabic).toContain('٢٠٣٥')
        expectDigitsFrom(formatDateTime(timestamp, 'UTC', 'fa'), extendedArabicIndic)
        expectDigitsFrom(formatDateTime(timestamp, 'UTC', 'ur'), latin)
        expectDigitsFrom(formatDateTime(timestamp, 'UTC', 'en'), latin)
        expectDigitsFrom(formatDateTime(timestamp, 'UTC', 'fr'), latin)
        expectDigitsFrom(formatBytes(1_500_000, 'ar'), arabicIndic)
        expectDigitsFrom(formatBytes(1_500_000, 'fa'), extendedArabicIndic)
    })

    test('a number interpolated into a catalog message uses the locale digits', () => {
        expect(formatMessageNumber(0, 'ar')).toBe('٠')
        expect(formatMessageNumber(5, 'ar')).toBe('٥')
        expect(digitsOf(formatMessageNumber(1_234, 'fa'))).toBe('۱۲۳۴')
        expect(digitsOf(formatMessageNumber(1_234, 'ur'))).toBe('1234')
        expect(formatMessageNumber(1_234, 'en')).toBe('1,234')
        expect(
            formatMessageNumber(1.5, 'ar', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        ).toBe('١٫٥')
    })

    test('calendar day numbers use the locale digits', () => {
        const day = new Date(Date.UTC(2035, 2, 14, 12))
        expect(digitsOf(localizeDigits(format(day, 'd', { locale: ar }), 'ar'))).toBe('١٤')
        expect(localizeDigits(format(day, 'yyyy', { locale: enUS }), 'en')).toBe('2035')
        expect(localizeDigits('08:30', 'fa')).toBe('۰۸:۳۰')
    })
})

describe('a year is a period, never a count', () => {
    test('no locale groups a year', () => {
        // A count of 2026 groups as 2,026 / 2 026 / ٢٬٠٢٦; a year never does,
        // and the month picker, the title and any export read the same year.
        for (const locale of ['en', 'fr', 'de', 'ar', 'fa', 'ur', 'ja', 'hi']) {
            expect(formatYear(2026, locale)).not.toMatch(/[,\u00a0\u202f\u066c\u060c.]/)
        }
        expect(formatYear(2026, 'en')).toBe('2026')
        expect(formatYear(2026, 'fr')).toBe('2026')
        expect(formatYear(2026, 'de')).toBe('2026')
    })

    test('a year keeps the locale digits', () => {
        expect(formatYear(2026, 'ar')).toBe('٢٠٢٦')
        expect(formatYear(1405, 'fa')).toBe('۱۴۰۵')
        expect(formatYear(2026, 'ur')).toBe('2026')
    })

    test('a month title names its year plainly, in either calendar', () => {
        const month = new Date(Date.UTC(2026, 2, 1, 12))
        // The title and the picker field must agree: both print the year with no
        // thousands mark, in the locale digits of whichever calendar it reads.
        for (const locale of ['en', 'fr', 'ar', 'fa']) {
            const title = formatMonthTitle(month, 'UTC', locale)
            expect(title).not.toMatch(/[,\u00a0\u202f\u066c]/)
            expect(title).toContain(digitsOf(formatMonthTitle(month, 'UTC', locale)).slice(-4))
        }
        expect(formatMonthTitle(month, 'UTC', 'en')).toBe('March 2026')
        expect(formatYear(1404, 'fa')).toBe('۱۴۰۴')
        expect(formatMonthTitle(month, 'UTC', 'fa')).toContain(formatYear(1404, 'fa'))
    })
})

describe('one date-time shape per locale', () => {
    test('the current year is implied and any other year is shown', () => {
        const year = new Date().getUTCFullYear()
        const current = Date.UTC(year, 0, 15, 9, 30)
        const future = Date.UTC(year + 7, 0, 15, 9, 30)
        expect(formatDateTime(current, 'UTC', 'en')).not.toContain(String(year))
        expect(formatDateTime(future, 'UTC', 'en')).toContain(String(year + 7))
        expect(formatDateTime(current, 'UTC', 'fr')).not.toContain(String(year))
        expect(formatDateTime(future, 'UTC', 'fr')).toContain(String(year + 7))
        const arabicYear = String(year + 7)
            .split('')
            .map(digit => arabicIndic[Number(digit)])
            .join('')
        expect(formatDateTime(future, 'UTC', 'ar')).toContain(arabicYear)
    })

    test('the date-only label is the date part of the date-time label', () => {
        const timestamp = Date.UTC(2035, 2, 14, 8, 30)
        for (const locale of ['en', 'fr', 'ar'] as const) {
            expect(formatDateTime(timestamp, 'UTC', locale)).toStartWith(
                formatDate(timestamp, 'UTC', locale)
            )
        }
    })

    test('the hour width follows the locale clock', () => {
        expect(clockHourStyle('en')).toBe('numeric')
        expect(clockHourStyle('ar')).toBe('numeric')
        expect(clockHourStyle('fr')).toBe('2-digit')
        expect(clockHourStyle('de')).toBe('2-digit')
        expect(clockHourStyle('ja')).toBe('2-digit')
    })

    /**
     * One fixed instant, printed by every entry point. The three shapes are the
     * same label split three ways, in the locale's own day-month order, clock
     * style, calendar and digits, so no surface can compose its own.
     */
    test('one instant reads one way in every locale', () => {
        const instant = Date.UTC(2035, 11, 16, 18, 0)
        const printed = [
            { label: 'Dec 16, 2035, 6:00 PM', locale: 'en' },
            { label: '16 déc. 2035, 18:00', locale: 'fr' },
            { label: '١٦ ديسمبر ٢٠٣٥، ٦:٠٠ م', locale: 'ar' },
            { label: '۲۵ آذر ۱۴۱۴، ۱۸:۰۰', locale: 'fa' },
            { label: '16. Dez. 2035, 18:00', locale: 'de' },
            { label: '2035年12月16日 18:00', locale: 'ja' },
        ] as const

        for (const { label, locale } of printed) {
            expect(formatInstant(instant, { locale, timeZone: 'UTC' })).toBe(label)
            expect(formatDateTime(instant, 'UTC', locale)).toBe(label)
            expect(label).toStartWith(formatDate(instant, 'UTC', locale))
            expect(label).toEndWith(formatTime(instant, 'UTC', locale))
        }
    })

    test('a project time names its zone once, in words after the comma', async () => {
        for (const locale of ['fr', 'ar', 'fa', 'de', 'ja'] as const) await loadLocale(locale)
        const instant = Date.UTC(2035, 11, 16, 18, 0)
        const printed = [
            { label: 'Dec 16, 2035, 6:00 PM, UTC time', locale: 'en' },
            { label: '16 déc. 2035, 18:00, heure UTC', locale: 'fr' },
            { label: '١٦ ديسمبر ٢٠٣٥، ٦:٠٠ م، بتوقيت UTC', locale: 'ar' },
            { label: '۲۵ آذر ۱۴۱۴، ۱۸:۰۰، به وقت UTC', locale: 'fa' },
            { label: '16. Dez. 2035, 18:00, Zeit in UTC', locale: 'de' },
            { label: '2035年12月16日 18:00, UTC時間', locale: 'ja' },
        ] as const

        for (const { label, locale } of printed) {
            const project = formatProjectDateTime(instant, 'UTC', locale, undefined, 'Europe/Paris')
            expect(project).toBe(label)
            // Once, and never as a decorative middle dot.
            expect(project.match(/UTC/g)).toHaveLength(1)
            expect(project).not.toContain('·')
        }
    })

    test('a zone is named in the reader’s own words, never an English place name', async () => {
        for (const locale of [
            'fr',
            'it',
            'de',
            'ar',
            'ja',
            'es',
            'pt',
            'nl',
            'fa',
            'zh',
            'ru',
            'ur',
        ] as const) {
            await loadLocale(locale)
        }
        const instant = Date.UTC(2035, 11, 16, 18, 0)
        // `Europe/Paris` sits in the middle of a metazone, where Intl carries no
        // exemplar city: it answers `CET` and `Ora dell'Europa centrale`, never
        // `Parigi`. Each locale therefore names the zone in its own words, and the
        // English place part of the IANA name never reaches a non-English sentence.
        const named = [
            { label: 'Ora dell’Europa centrale', locale: 'it' },
            { label: 'heure d’Europe centrale', locale: 'fr' },
            { label: 'Mitteleuropäische Zeit', locale: 'de' },
            { label: 'توقيت وسط أوروبا', locale: 'ar' },
            { label: '中央ヨーロッパ時間', locale: 'ja' },
        ] as const

        for (const { label, locale } of named) {
            expect(
                formatProjectDateTime(
                    instant,
                    'Europe/Paris',
                    locale,
                    undefined,
                    'America/New_York'
                )
            ).toEndWith(label)
        }
        // An abbreviation keeps its own shape, without the preposition a place takes.
        for (const { label, locale } of [
            { label: 'ora UTC', locale: 'it' },
            { label: 'heure UTC', locale: 'fr' },
            { label: 'Zeit in UTC', locale: 'de' },
            { label: 'بتوقيت UTC', locale: 'ar' },
            { label: 'UTC時間', locale: 'ja' },
        ] as const) {
            expect(
                formatProjectDateTime(instant, 'UTC', locale, undefined, 'Europe/Paris')
            ).toEndWith(label)
        }
        // The wording the review rejected.
        expect(
            formatProjectDateTime(instant, 'UTC', 'fr', undefined, 'Europe/Paris')
        ).not.toContain('heure de UTC')
    })

    test('an IANA city reaches only the sentence that reads it as its own word', () => {
        const instant = Date.UTC(2035, 11, 16, 18, 0)
        for (const locale of [
            'it',
            'fr',
            'de',
            'ar',
            'fa',
            'ja',
            'zh',
            'ru',
            'ur',
            'pl',
        ] as const) {
            const label = formatProjectDateTime(
                instant,
                'Europe/Paris',
                locale,
                undefined,
                'America/New_York'
            )
            expect(label).not.toContain('Paris')
            // Every non-English locale names the zone in words of its own.
            expect(zoneLabel('Europe/Paris', locale).kind).toBe('name')
        }
        expect(
            formatProjectDateTime(instant, 'Europe/Paris', 'en', undefined, 'America/New_York')
        ).toEndWith('Paris time')
        expect(zoneLabel('Europe/Paris', 'en')).toEqual({ kind: 'place', text: 'Paris' })
    })

    test('a sentence that names the zone gets its words, never the IANA id', async () => {
        for (const locale of ['it', 'fr', 'de', 'ar', 'ja', 'en'] as const) await loadLocale(locale)
        // The composer's manual-publish hint names the zone in running text. An
        // IANA id there is an English place name in a technical spelling.
        const named = [
            { label: 'Ora dell’Europa centrale', locale: 'it' },
            { label: 'heure d’Europe centrale', locale: 'fr' },
            { label: 'Mitteleuropäische Zeit', locale: 'de' },
            { label: 'توقيت وسط أوروبا', locale: 'ar' },
            { label: '中央ヨーロッパ時間', locale: 'ja' },
            { label: 'Paris time', locale: 'en' },
        ] as const

        for (const { label, locale } of named) {
            const printed = projectZoneName('Europe/Paris', locale)
            expect(printed).toBe(label)
            expect(printed).not.toContain('/')
        }
    })

    test('the zone place is an abbreviation or a city, never a guess', () => {
        for (const place of ['UTC', 'GMT', 'GMT+3', 'EST5EDT', 'CET']) {
            expect(isZoneAbbreviation(place)).toBe(true)
        }
        for (const place of ['Paris', 'New York', 'Buenos Aires', 'Kolkata', 'São Paulo']) {
            expect(isZoneAbbreviation(place)).toBe(false)
        }
        expect(zonePlace('Europe/Paris')).toBe('Paris')
        expect(zonePlace('America/New_York')).toBe('New York')
        expect(zonePlace('UTC')).toBe('UTC')
        expect(zonePlace('Etc/GMT+3')).toBe('GMT+3')
    })

    test("a time shown in the reader's own zone carries no label", () => {
        const instant = Date.UTC(2035, 11, 16, 18, 0)
        for (const locale of ['en', 'fr', 'ar', 'fa'] as const) {
            const viewer = formatViewerDateTime(instant, locale, 'Europe/Paris')
            expect(viewer).toBe(formatDateTime(instant, 'Europe/Paris', locale))
            expect(viewer).not.toContain('time')
            expect(viewer).not.toContain('heure')
            expect(viewer).not.toContain('بتوقيت')
        }
    })
})

describe('the locale calendar system', () => {
    const noonUtc = (isoDay: string) => new Date(`${isoDay}T12:00:00Z`)

    test('reads the calendar Intl assigns to each locale', () => {
        expect(calendarForLocale('fa')).toBe('persian')
        expect(calendarForLocale('th')).toBe('buddhist')
        expect(calendarForLocale('en')).toBe('gregory')
        expect(calendarForLocale('fr')).toBe('gregory')
        expect(calendarForLocale('ar')).toBe('gregory')
    })

    test('Esfand 1413 starts on 20 February 2035 and has 29 days', () => {
        const inside = noonUtc('2035-03-01')
        expect(civilMonthStart(inside, 'UTC', 'persian').getTime()).toBe(Date.UTC(2035, 1, 20))
        expect(civilMonthLength(inside, 'UTC', 'persian')).toBe(29)
        expect(getCivilCalendarParts(noonUtc('2035-02-19'), 'UTC', 'persian')).toEqual({
            year: 1413,
            month: 11,
            day: 30,
        })
    })

    test('steps across Nowruz and across a Persian year', () => {
        const esfand1404 = noonUtc('2026-02-20')
        const farvardin1405 = addCivilMonths(esfand1404, 1, 'UTC', 'persian')
        expect(farvardin1405.getTime()).toBe(noonUtc('2026-03-21').getTime())
        expect(getCivilCalendarParts(farvardin1405, 'UTC', 'persian')).toEqual({
            year: 1405,
            month: 1,
            day: 1,
        })
        expect(addCivilMonths(farvardin1405, -1, 'UTC', 'persian').getTime()).toBe(
            esfand1404.getTime()
        )
        const farvardin1414 = noonUtc('2035-03-21')
        expect(addCivilMonths(farvardin1414, -1, 'UTC', 'persian').getTime()).toBe(
            noonUtc('2035-02-20').getTime()
        )
    })

    test('keeps a month-end anchor on the target month end', () => {
        const lastEsfand = noonUtc('2035-03-20')
        const farvardin = addCivilMonths(lastEsfand, 1, 'UTC', 'persian')
        expect(getCivilCalendarParts(farvardin, 'UTC', 'persian')).toEqual({
            year: 1414,
            month: 1,
            day: 31,
        })
        expect(addCivilMonths(farvardin, -1, 'UTC', 'persian').getTime()).toBe(lastEsfand.getTime())
    })

    test('applies the same rule to the Buddhist calendar in Thai', () => {
        expect(getCivilCalendarParts(noonUtc('2035-03-01'), 'UTC', 'buddhist')).toEqual({
            year: 2578,
            month: 3,
            day: 1,
        })
        expect(civilMonthLength(noonUtc('2035-03-15'), 'UTC', 'buddhist')).toBe(31)
        const january = addCivilMonths(noonUtc('2035-12-15'), 1, 'UTC', 'buddhist')
        expect(getCivilCalendarParts(january, 'UTC', 'buddhist')).toEqual({
            year: 2579,
            month: 1,
            day: 15,
        })
    })

    test('builds a month cursor at noon in the project zone', () => {
        const cursor = civilMonthCursor(
            1413,
            12,
            noonUtc('2035-03-01'),
            'America/New_York',
            'persian'
        )
        expect(cursor.getTime()).toBe(Date.UTC(2035, 1, 20, 17))
        expect(getCivilCalendarParts(cursor, 'America/New_York', 'persian')).toEqual({
            year: 1413,
            month: 12,
            day: 1,
        })
        const farvardin = civilMonthCursor(1414, 1, noonUtc('2035-03-01'), 'UTC', 'persian')
        expect(farvardin.getTime()).toBe(Date.UTC(2035, 2, 21, 12))
    })

    test('finds the month start in the project zone, not the host zone', () => {
        const start = civilMonthStart(noonUtc('2035-02-20'), 'Pacific/Kiritimati', 'persian')
        expect(start.getTime()).toBe(Date.UTC(2035, 1, 19, 10))
    })
})

describe('reading numbers and times back', () => {
    test('accepts the locale digits in a typed time', () => {
        expect(parseClockTime('٨:٣٠')).toBe('08:30')
        expect(parseClockTime('۸:۳۰')).toBe('08:30')
        expect(parseClockTime('8:30')).toBe('08:30')
    })

    test('reads grouped numbers typed with locale digits and marks', () => {
        expect(parseLocalizedNumber('١٬٢٣٤', 'ar')).toBe(1234)
        expect(parseLocalizedNumber('۱۲۳۴', 'fa')).toBe(1234)
        expect(parseLocalizedNumber('1,234', 'en')).toBe(1234)
    })
})

describe('message numbers follow the current locale', () => {
    const previous = getLocale
    beforeAll(() => overwriteGetLocale(() => 'ar'))
    afterAll(() => overwriteGetLocale(previous))

    test('the default locale is the locale the message renders in', () => {
        expect(formatMessageNumber(5)).toBe('٥')
    })

    test('a count in a sentence reads in the same digits as every other count', async () => {
        for (const locale of ['ar', 'fa', 'en', 'fr'] as const) await loadLocale(locale)
        // The checklist sentence the review read as `0 of 5` in Arabic and Persian:
        // both counts arrive through `formatMessageNumber`, so the sentence carries
        // the locale's own numerals beside its own words.
        const numerals = [
            { digits: /[\u0660-\u0669]/, locale: 'ar', latin: false },
            { digits: /[\u06f0-\u06f9]/, locale: 'fa', latin: false },
            { digits: /[0-9]/, locale: 'en', latin: true },
            { digits: /[0-9]/, locale: 'fr', latin: true },
        ] as const

        for (const { digits, locale, latin } of numerals) {
            const printed = m.checklist_progress_done(
                { done: formatMessageNumber(0, locale), total: formatMessageNumber(5, locale) },
                { locale }
            )
            expect(printed).toMatch(digits)
            if (!latin) expect(printed).not.toMatch(/[0-9]/)
        }
    })
})
