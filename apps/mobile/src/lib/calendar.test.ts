import { describe, expect, it } from 'bun:test'

import {
    buildWeekStrip,
    dayKeyFromParts,
    dayMarksForCells,
    parseDayKey,
    shiftDayKey,
    shiftMonthKey,
    todayKeyInTimeZone,
} from './calendar'
import { buildMonthGrid } from './queue'

describe('parseDayKey and dayKeyFromParts', () => {
    it('round-trips a valid day key', () => {
        expect(parseDayKey('2026-12-15')).toEqual({ year: 2026, month: 12, day: 15 })
        expect(dayKeyFromParts({ year: 2026, month: 1, day: 5 })).toBe('2026-01-05')
    })

    it('rejects malformed keys and impossible days', () => {
        expect(parseDayKey('2026-13-01')).toBeNull()
        expect(parseDayKey('2026-02-30')).toBeNull()
        expect(parseDayKey('15-12-2026')).toBeNull()
        expect(parseDayKey('')).toBeNull()
    })
})

describe('buildWeekStrip', () => {
    it('returns the Monday-first week containing the anchor day', () => {
        // 2026-12-15 is a Tuesday, so the week starts Monday 2026-12-14.
        const strip = buildWeekStrip('2026-12-15', 'UTC')
        expect(strip.map(cell => cell.key)).toEqual([
            '2026-12-14',
            '2026-12-15',
            '2026-12-16',
            '2026-12-17',
            '2026-12-18',
            '2026-12-19',
            '2026-12-20',
        ])
        expect(strip).toHaveLength(7)
    })

    it('starts on the anchor itself when the anchor is a Monday', () => {
        const strip = buildWeekStrip('2026-12-14', 'UTC')
        expect(strip[0]?.key).toBe('2026-12-14')
        expect(strip[6]?.key).toBe('2026-12-20')
    })

    it('crosses month and year boundaries', () => {
        // 2027-01-01 is a Friday; its week starts in the previous year.
        const strip = buildWeekStrip('2027-01-01', 'UTC')
        expect(strip[0]?.key).toBe('2026-12-28')
        expect(strip[6]?.key).toBe('2027-01-03')
    })

    it('returns no cells for an invalid anchor', () => {
        expect(buildWeekStrip('not-a-day', 'UTC')).toEqual([])
    })

    it('keeps midday timestamps in the project zone', () => {
        const strip = buildWeekStrip('2026-12-15', 'America/New_York')
        const tuesday = strip.find(cell => cell.key === '2026-12-15')
        expect(tuesday?.day).toBe(15)
        // Midday in New York is 17:00 UTC, so the cell day never shifts.
        expect(new Date(tuesday?.timestamp ?? 0).toISOString()).toBe('2026-12-15T17:00:00.000Z')
    })
})

describe('shiftDayKey and shiftMonthKey', () => {
    it('shifts by whole days across month ends', () => {
        expect(shiftDayKey('2026-12-15', 7)).toBe('2026-12-22')
        expect(shiftDayKey('2026-12-15', -7)).toBe('2026-12-08')
        expect(shiftDayKey('2026-12-31', 1)).toBe('2027-01-01')
        expect(shiftDayKey('2026-03-01', -1)).toBe('2026-02-28')
    })

    it('shifts by whole months and clamps the day', () => {
        expect(shiftMonthKey('2026-12-15', 1)).toBe('2027-01-15')
        expect(shiftMonthKey('2026-12-15', -1)).toBe('2026-11-15')
        expect(shiftMonthKey('2026-01-31', 1)).toBe('2026-02-28')
        expect(shiftMonthKey('2026-03-31', -1)).toBe('2026-02-28')
        expect(shiftMonthKey('2026-12-31', 12)).toBe('2027-12-31')
    })

    it('leaves an invalid key unchanged', () => {
        expect(shiftDayKey('bogus', 7)).toBe('bogus')
        expect(shiftMonthKey('bogus', 1)).toBe('bogus')
    })
})

describe('dayMarksForCells', () => {
    it('marks a day holding work and leaves empty days unmarked', () => {
        const cells = buildMonthGrid(2026, 11, 'UTC')
        const byDay = new Map<string, readonly { state: string }[]>([
            ['2026-12-15', [{ state: 'scheduled' }]],
            ['2026-12-16', [{ state: 'scheduled' }, { state: 'draft' }]],
            ['2027-05-01', [{ state: 'scheduled' }]],
            ['2026-12-17', []],
        ])
        const marks = dayMarksForCells(cells, byDay)
        expect(marks.get('2026-12-15')).toBe('busy')
        expect(marks.get('2026-12-16')).toBe('busy')
        expect(marks.has('2027-05-01')).toBe(false)
        expect(marks.has('2026-12-17')).toBe(false)
        expect(marks.size).toBe(2)
    })

    it('lets a failed or uncertain publication outrank everything else that day', () => {
        const cells = buildMonthGrid(2026, 11, 'UTC')
        const byDay = new Map<string, readonly { state: string }[]>([
            ['2026-12-15', [{ state: 'scheduled' }, { state: 'failed' }]],
            ['2026-12-16', [{ state: 'ambiguous' }]],
        ])
        const marks = dayMarksForCells(cells, byDay)
        expect(marks.get('2026-12-15')).toBe('failed')
        expect(marks.get('2026-12-16')).toBe('failed')
    })

    it('agrees with the week strip keys', () => {
        const strip = buildWeekStrip('2026-12-15', 'UTC')
        const byDay = new Map<string, readonly { state: string }[]>([
            ['2026-12-14', [{ state: 'published' }]],
        ])
        const marks = dayMarksForCells(strip, byDay)
        expect(marks.get('2026-12-14')).toBe('busy')
        expect(marks.size).toBe(1)
    })
})

describe('todayKeyInTimeZone', () => {
    it('names the day an instant falls on in the given zone', () => {
        // 04:30 UTC on 1 January is still 31 December in New York.
        const newYearUtc = Date.UTC(2026, 0, 1, 4, 30)
        expect(todayKeyInTimeZone(newYearUtc, 'America/New_York')).toBe('2025-12-31')
        expect(todayKeyInTimeZone(newYearUtc, 'UTC')).toBe('2026-01-01')
        // 23:30 UTC on 15 December is already 16 December in Auckland
        // while Lisbon still has the 15th: the zones name different todays.
        const lateUtc = Date.UTC(2026, 11, 15, 23, 30)
        expect(todayKeyInTimeZone(lateUtc, 'Europe/Lisbon')).toBe('2026-12-15')
        expect(todayKeyInTimeZone(lateUtc, 'Pacific/Auckland')).toBe('2026-12-16')
    })
})
