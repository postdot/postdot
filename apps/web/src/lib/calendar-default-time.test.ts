import { describe, expect, test } from 'bun:test'

import { defaultTimeOn } from './calendar-default-time'
import { getZonedDateTimeParts } from './date-time'

/** The wall clock a proposed time lands on, read the way the calendar reads it. */
function wallClock(date: Date, timeZone: string) {
    const parts = getZonedDateTimeParts(date.getTime(), timeZone)
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`
}

describe('calendar default time', () => {
    test('proposes nine in the morning on another day', () => {
        const day = new Date(Date.UTC(2026, 8, 12, 9))
        const proposed = defaultTimeOn(day, 'Europe/Paris', Date.UTC(2026, 8, 1, 8))

        expect(wallClock(proposed, 'Europe/Paris')).toBe('09:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 8, 12, 7))
    })

    test('resolves nine on a spring-forward day with the offset in force after it', () => {
        // 01:30 in New York on the day it moves to daylight time at 02:00: nine
        // o'clock is already on the summer offset, an hour earlier than before it.
        const day = new Date(Date.UTC(2026, 2, 8, 6, 30))
        const proposed = defaultTimeOn(day, 'America/New_York', Date.UTC(2026, 2, 1, 12))

        expect(wallClock(proposed, 'America/New_York')).toBe('09:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 2, 8, 13))
    })

    test('resolves nine on a fall-back day with the offset in force after it', () => {
        const day = new Date(Date.UTC(2026, 10, 1, 4, 30))
        const proposed = defaultTimeOn(day, 'America/New_York', Date.UTC(2026, 9, 20, 12))

        expect(wallClock(proposed, 'America/New_York')).toBe('09:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 10, 1, 14))
    })

    test('keeps the next hour on the project clock in a :30 zone', () => {
        // 10:20 in Kolkata. The next full hour there is 11:00, which is 05:30 UTC,
        // not the UTC hour 05:00 that would read back as 10:30.
        const now = Date.UTC(2026, 8, 12, 4, 50)
        const proposed = defaultTimeOn(new Date(now), 'Asia/Kolkata', now)

        expect(wallClock(proposed, 'Asia/Kolkata')).toBe('11:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 8, 12, 5, 30))
    })

    test('keeps the next hour on the project clock in a :45 zone', () => {
        const now = Date.UTC(2026, 8, 12, 4, 50)
        const proposed = defaultTimeOn(new Date(now), 'Asia/Kathmandu', now)

        expect(wallClock(proposed, 'Asia/Kathmandu')).toBe('11:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 8, 12, 5, 15))
    })

    test('moves past the hour already running instead of proposing it', () => {
        const now = Date.UTC(2026, 8, 12, 5, 30)
        const proposed = defaultTimeOn(new Date(now), 'Asia/Kolkata', now)

        expect(wallClock(proposed, 'Asia/Kolkata')).toBe('12:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 8, 12, 6, 30))
    })

    test('stays at nine while the project morning has not arrived', () => {
        // 07:10 in Kolkata on the same day: nine is still ahead.
        const now = Date.UTC(2026, 8, 12, 1, 40)
        const proposed = defaultTimeOn(new Date(now), 'Asia/Kolkata', now)

        expect(wallClock(proposed, 'Asia/Kolkata')).toBe('09:00')
        expect(proposed.getTime()).toBe(Date.UTC(2026, 8, 12, 3, 30))
    })
})
