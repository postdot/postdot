import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { format } from 'date-fns'
import { ar, enUS } from 'date-fns/locale'

import { getLocale, overwriteGetLocale } from '@/paraglide/runtime.js'

import { parseClockTime } from './date-time'
import {
    clockHourStyle,
    formatBytes,
    formatDate,
    formatDateTime,
    formatNumber,
    localizeDigits,
    numberingSystemForLocale,
} from './format'
import { parseLocalizedNumber } from './localized-number'
import { formatMessageNumber } from './message-number'

const latin = '0123456789'
const arabicIndic = '٠١٢٣٤٥٦٧٨٩'
const extendedArabicIndic = '۰۱۲۳۴۵۶۷۸۹'

function digitsOf(text: string): string {
    return [...text].filter(character => /\p{Nd}/u.test(character)).join('')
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
})
