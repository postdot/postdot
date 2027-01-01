import { describe, expect, it, setSystemTime, test } from 'bun:test'

import * as m from '../paraglide/messages.js'
import {
    dateTimeLocalErrorMessage,
    detectDefaultProjectTimeZone,
    formatClockTime,
    formatProjectDateTime,
    formatProjectDateTimeParts,
    parseClockTime,
    moveProjectSchedule,
    formatCivilSchedule,
    formatProjectTime,
    futureScheduleSeed,
    listSupportedProjectTimeZones,
    projectZoneSuffix,
    parseDateTimeLocal,
    toDateTimeLocal,
} from './date-time'
import { usesTwelveHourClock } from './format'

/* cspell:disable — the zone and count words this file asserts are French and Arabic. */

describe('local date-time helpers', () => {
    it('round-trips a timestamp through the datetime-local representation', () => {
        const timestamp = Date.UTC(2026, 0, 2, 12, 34)

        expect(parseDateTimeLocal(toDateTimeLocal(timestamp))).toBe(timestamp)
    })

    it('distinguishes an empty value from an invalid value', () => {
        expect(parseDateTimeLocal('')).toBeNull()
        expect(parseDateTimeLocal('not-a-date')).toBe('invalid')
    })

    it('resolves and formats values in the project timezone', () => {
        const timestamp = Date.UTC(2026, 0, 2, 5, 34)

        expect(toDateTimeLocal(timestamp, 'America/New_York')).toBe('2026-01-02T00:34')
        expect(parseDateTimeLocal('2026-01-02T00:34', 'America/New_York')).toBe(timestamp)
        // The year is said once it is over where the project is, not in UTC.
        try {
            setSystemTime(Date.UTC(2027, 0, 1, 1))
            expect(formatProjectDateTime(timestamp, 'America/New_York')).not.toContain('2026')
            setSystemTime(Date.UTC(2027, 0, 1, 12))
            expect(formatProjectDateTime(timestamp, 'America/New_York')).toContain('Jan 2, 2026')
        } finally {
            setSystemTime()
        }
        expect(formatProjectDateTime(timestamp, 'America/New_York')).toContain('12:34 AM')
    })

    it('names the zone only when it differs from the viewer zone', () => {
        const timestamp = Date.UTC(2026, 0, 2, 5, 34)

        // The viewer zone is injected, so both directions run on every machine timezone.
        expect(formatProjectDateTime(timestamp, 'UTC', 'en', undefined, 'Europe/Paris')).toContain(
            ', UTC time'
        )
        expect(
            formatProjectDateTime(timestamp, 'Europe/Paris', 'en', undefined, 'Europe/Paris')
        ).not.toContain('Paris time')
        expect(
            formatProjectDateTime(timestamp, 'America/New_York', 'en', undefined, 'UTC')
        ).toContain('New York time')
        expect(
            formatProjectTime(timestamp, 'America/New_York', 'en', { viewerTimeZone: 'UTC' })
        ).toContain('New York time')
        expect(
            formatProjectTime(timestamp, 'America/New_York', 'en', {
                viewerTimeZone: 'America/New_York',
            })
        ).not.toContain('New York time')
        expect(projectZoneSuffix('UTC', 'Europe/Paris')).toBe(', UTC time')
        expect(projectZoneSuffix('UTC', 'UTC')).toBe('')
        // By offset, not by name: two names for one offset read the same wall time.
        expect(
            formatProjectTime(timestamp, 'Asia/Kolkata', 'en', {
                viewerTimeZone: 'Asia/Calcutta',
            })
        ).not.toContain('Kolkata time')
        expect(
            formatProjectDateTime(timestamp, 'Europe/Berlin', 'en', undefined, 'Europe/Paris')
        ).not.toContain('Berlin time')
        expect(projectZoneSuffix('Asia/Kolkata', 'Asia/Calcutta', timestamp)).toBe('')
        // The offset is compared at the instant shown: London matches UTC in winter
        // and differs in summer, so the label follows the instant, not the date today.
        const winter = Date.UTC(2026, 0, 15, 12)
        const summer = Date.UTC(2026, 6, 15, 12)
        expect(projectZoneSuffix('Europe/London', 'UTC', winter)).toBe('')
        expect(projectZoneSuffix('Europe/London', 'UTC', summer)).toBe(', London time')
        expect(
            formatProjectDateTime(winter, 'Europe/London', 'en', undefined, 'UTC')
        ).not.toContain('London time')
        expect(formatProjectDateTime(summer, 'Europe/London', 'en', undefined, 'UTC')).toContain(
            'London time'
        )
    })

    it('omits the current year and keeps other years', () => {
        const now = new Date()
        const current = Date.UTC(now.getUTCFullYear(), 5, 15, 12)
        const previous = Date.UTC(now.getUTCFullYear() - 1, 5, 15, 12)
        expect(formatProjectDateTime(current, 'UTC')).not.toContain(String(now.getUTCFullYear()))
        expect(formatProjectDateTime(previous, 'UTC')).toContain(String(now.getUTCFullYear() - 1))
    })

    it('uses the project timezone when a timestamp crosses UTC midnight', () => {
        const timestamp = Date.UTC(2026, 8, 13, 1, 30)

        expect(toDateTimeLocal(timestamp, 'America/New_York')).toBe('2026-09-12T21:30')
    })

    it('rejects nonexistent and ambiguous daylight-saving local times', () => {
        expect(parseDateTimeLocal('2026-03-08T02:30', 'America/New_York')).toBe('nonexistent')
        expect(parseDateTimeLocal('2026-11-01T01:30', 'America/New_York')).toBe('ambiguous')
    })

    it('resolves a southern-European summer offset explicitly', () => {
        const timestamp = Date.UTC(2026, 6, 1, 10, 0)

        expect(parseDateTimeLocal('2026-07-01T12:00', 'Europe/Paris')).toBe(timestamp)
        expect(toDateTimeLocal(timestamp, 'Europe/Paris')).toBe('2026-07-01T12:00')
    })

    it('detects a valid default project timezone and lists supported IANA zones with UTC first', () => {
        const detected = detectDefaultProjectTimeZone()
        expect(detected.length).toBeGreaterThan(0)
        expect(() => Intl.DateTimeFormat('en-US', { timeZone: detected })).not.toThrow()

        const zones = listSupportedProjectTimeZones('Europe/Paris')
        expect(zones[0]).toBe('UTC')
        expect(zones).toContain('Europe/Paris')
        expect(zones).toContain('America/New_York')
    })
})

describe('reschedule seeding', () => {
    it('keeps a future current time and replaces past or sub-minute seeds with the next hour', () => {
        const now = Date.UTC(2026, 0, 2, 12, 34, 30)
        const fallback = Date.UTC(2026, 0, 2, 13, 35)

        expect(futureScheduleSeed(now + 3_600_000, now)).toBe(now + 3_600_000)
        expect(futureScheduleSeed(now - 60_000, now)).toBe(fallback)
        expect(futureScheduleSeed(now + 20_000, now)).toBe(fallback)
        expect(futureScheduleSeed(now, now)).toBe(fallback)
        expect(futureScheduleSeed(null, now)).toBe(fallback)
        expect(futureScheduleSeed(undefined, now)).toBe(fallback)
    })
})

describe('civil schedule display', () => {
    it('keeps project wall time without interpreting it in the browser timezone', () => {
        expect(formatCivilSchedule('2026-03-08T02:30', 'en')).toMatch(/(^|\D)2:30\s?AM/)
        expect(formatCivilSchedule('2026-03-08T02:30', 'fr')).toContain('02:30')
    })
    it('rejects malformed and impossible saved values without throwing', () => {
        for (const value of ['', 'broken', '2026-02-30T12:00', '2026-10-04T12:00Z']) {
            expect(formatCivilSchedule(value, 'en')).toBe('')
        }
    })
})

describe('moving project schedules', () => {
    it('keeps 09:00 across spring and autumn DST changes for days and weeks', () => {
        for (const [from, to, hours] of [
            ['2027-03-27T09:00', '2027-03-28T09:00', 23],
            ['2027-10-30T09:00', '2027-10-31T09:00', 25],
        ] as const) {
            const start = parseDateTimeLocal(from, 'Europe/Paris') as number
            const end = parseDateTimeLocal(to, 'Europe/Paris') as number
            expect(moveProjectSchedule(start, 1, '24', 'Europe/Paris')).toBe(end)
            expect(end - start).toBe(hours * 3_600_000)
            expect(moveProjectSchedule(end, -1, '24', 'Europe/Paris')).toBe(start)
            expect(moveProjectSchedule(start, 24, '1', 'Europe/Paris')).toBe(start + 86_400_000)
            const week = moveProjectSchedule(start, 1, '168', 'Europe/Paris') as number
            expect(toDateTimeLocal(week, 'Europe/Paris').slice(-5)).toBe('09:00')
        }
    })
    it('rejects nonexistent and ambiguous destination times', () => {
        const spring = parseDateTimeLocal('2027-03-27T02:30', 'Europe/Paris') as number
        const autumn = parseDateTimeLocal('2027-10-30T02:30', 'Europe/Paris') as number
        expect(moveProjectSchedule(spring, 1, '24', 'Europe/Paris')).toBe('nonexistent')
        expect(moveProjectSchedule(autumn, 1, '24', 'Europe/Paris')).toBe('ambiguous')
    })
})

describe('clock time in the reader’s format', () => {
    test('formats for twelve- and twenty-four-hour locales', () => {
        expect(usesTwelveHourClock('en')).toBe(true)
        expect(usesTwelveHourClock('fr')).toBe(false)
        expect(formatClockTime('13:41', 'en')).toMatch(/^1:41\s?PM$/)
        expect(formatClockTime('00:05', 'en')).toMatch(/^12:05\s?AM$/)
        expect(formatClockTime('13:41', 'fr')).toBe('13:41')
    })

    test('reads what people type', () => {
        expect(parseClockTime('1:41 pm')).toBe('13:41')
        expect(parseClockTime('1 PM')).toBe('13:00')
        expect(parseClockTime('12am')).toBe('00:00')
        expect(parseClockTime('12:30 p.m.')).toBe('12:30')
        expect(parseClockTime('13:41')).toBe('13:41')
        expect(parseClockTime('0905')).toBe('09:05')
        expect(parseClockTime('9:5')).toBeNull()
        expect(parseClockTime('13 pm')).toBeNull()
        expect(parseClockTime('24:00')).toBeNull()
    })

    test('splits a schedule where the zone words begin', () => {
        // Wednesday 14 March 2035, 09:30 in Paris; the reader stands in UTC.
        const planned = Date.UTC(2035, 2, 14, 8, 30)
        const parts = formatProjectDateTimeParts(planned, 'Europe/Paris', 'fr', undefined, 'UTC')

        // P10: the date column shows these on two lines, so neither half is cut mid-word.
        expect(parts.label).toBe('14 mars 2035, 09:30')
        expect(parts.zone).toBe('heure d’Europe centrale')
        // Together they say exactly what the one-line schedule says.
        expect(`${parts.label}, ${parts.zone}`).toBe(
            formatProjectDateTime(planned, 'Europe/Paris', 'fr', undefined, 'UTC')
        )
        // An Arabic comma separates there, so the split follows the locale, not a literal.
        const arabic = formatProjectDateTimeParts(planned, 'Europe/Paris', 'ar', undefined, 'UTC')
        expect(arabic.zone.startsWith('،')).toBe(false)
        expect(arabic.zone).toBe('توقيت وسط أوروبا')
        // Same offset on both sides: nothing to name, so the zone line stays empty.
        expect(formatProjectDateTimeParts(planned, 'UTC', 'en', undefined, 'UTC')).toEqual({
            label: 'Mar 14, 2035, 8:30 AM',
            zone: '',
        })
        // Work with no moment yet says so on the first line, with no zone line under it.
        expect(formatProjectDateTimeParts(null, 'UTC', 'en')).toEqual({
            label: m.publication_unscheduled(undefined, { locale: 'en' }),
            zone: '',
        })
    })

    test('names the zone once in the past-time message', () => {
        const message = dateTimeLocalErrorMessage('past', {
            now: Date.UTC(2026, 11, 16, 11, 31),
            timeZone: 'UTC',
            locale: 'en',
        })
        expect(message.match(/UTC/g)).toHaveLength(1)
    })
})
