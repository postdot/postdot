import { describe, expect, test } from 'bun:test'

import { format } from 'date-fns'
import { enUS } from 'date-fns/locale'

import { urduLocale } from './date-fns-locale-ur'

// Saturday 12 September 2026, noon UTC.
const saturday = new Date(Date.UTC(2026, 8, 12, 12))

// The platform is the oracle for the names: the locale must agree with the reader's
// own locale data, which is what makes the calendar read as Urdu and not as English.
const platformMonth = new Intl.DateTimeFormat('ur', { month: 'long', timeZone: 'UTC' }).format(
    saturday
)
const platformWeekday = new Intl.DateTimeFormat('ur', { weekday: 'long', timeZone: 'UTC' }).format(
    saturday
)

describe('urdu calendar locale', () => {
    test('names the month and the weekday the way the platform names them', () => {
        expect(format(saturday, 'MMMM', { locale: urduLocale })).toBe(platformMonth)
        expect(format(saturday, 'EEEE', { locale: urduLocale })).toBe(platformWeekday)
        expect(format(saturday, 'MMMM', { locale: urduLocale })).not.toBe(
            format(saturday, 'MMMM', { locale: enUS })
        )
    })

    test('writes the day before the month and keeps the 12-hour clock', () => {
        expect(format(saturday, 'P', { locale: urduLocale })).toBe('12/09/2026')
        expect(format(saturday, 'PP', { locale: urduLocale })).toContain(platformMonth)
    })

    test('starts the week on Sunday, as the locale counts it', () => {
        expect(urduLocale.options?.weekStartsOn).toBe(0)
    })
})
