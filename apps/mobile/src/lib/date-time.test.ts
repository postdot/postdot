import { describe, expect, it } from 'bun:test'

import {
    dayKeyInTimeZone,
    getZonedDateTimeParts,
    parseDateTimeLocal,
    resolveProjectTimeZone,
    toDateTimeLocal,
} from './date-time'

const newYork = 'America/New_York'

describe('parseDateTimeLocal', () => {
    it('parses a plain civil time in the project zone', () => {
        const parsed = parseDateTimeLocal('2026-06-15T09:30', newYork)
        expect(typeof parsed).toBe('number')
        if (typeof parsed !== 'number') return
        expect(getZonedDateTimeParts(parsed, newYork)).toEqual({
            year: 2026,
            month: 6,
            day: 15,
            hour: 9,
            minute: 30,
        })
    })
    it('reports DST spring-forward times as nonexistent', () => {
        expect(parseDateTimeLocal('2026-03-08T02:30', newYork)).toBe('nonexistent')
    })
    it('reports DST fall-back times as ambiguous', () => {
        expect(parseDateTimeLocal('2026-11-01T01:30', newYork)).toBe('ambiguous')
    })
    it('rejects malformed and out-of-range values as invalid', () => {
        expect(parseDateTimeLocal('2026-13-01T00:00', newYork)).toBe('invalid')
        expect(parseDateTimeLocal('2026-02-30T10:00', newYork)).toBe('invalid')
        expect(parseDateTimeLocal('not-a-date', newYork)).toBe('invalid')
        expect(parseDateTimeLocal('', newYork)).toBeNull()
    })
    it('round-trips through toDateTimeLocal', () => {
        const timestamp = Date.UTC(2026, 0, 15, 14, 30)
        expect(toDateTimeLocal(timestamp, newYork)).toBe('2026-01-15T09:30')
        expect(parseDateTimeLocal(toDateTimeLocal(timestamp, newYork), newYork)).toBe(timestamp)
    })
})

describe('resolveProjectTimeZone', () => {
    it('keeps a valid project zone and falls back to UTC otherwise', () => {
        expect(resolveProjectTimeZone('Europe/Paris')).toBe('Europe/Paris')
        expect(resolveProjectTimeZone('Not/AZone')).toBe('UTC')
        expect(resolveProjectTimeZone(undefined)).toBe('UTC')
        expect(resolveProjectTimeZone(null)).toBe('UTC')
        expect(resolveProjectTimeZone('')).toBe('UTC')
    })
})

describe('dayKeyInTimeZone', () => {
    it('keys days by the project zone, not the device zone', () => {
        const timestamp = Date.UTC(2026, 0, 1, 4, 30)
        expect(dayKeyInTimeZone(timestamp, newYork)).toBe('2025-12-31')
        expect(dayKeyInTimeZone(timestamp, 'UTC')).toBe('2026-01-01')
        expect(dayKeyInTimeZone(timestamp, 'Asia/Tokyo')).toBe('2026-01-01')
    })
})
