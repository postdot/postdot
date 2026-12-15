import { describe, expect, it } from 'bun:test'

import {
    buildWeekStrip,
    dayDotCount,
    dayKeyFromParts,
    dotCountsForCells,
    parseDayKey,
    shiftDayKey,
    shiftMonthKey,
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

describe('dayDotCount and dotCountsForCells', () => {
    it('caps dots at three and floors odd counts', () => {
        expect(dayDotCount(0)).toBe(0)
        expect(dayDotCount(1)).toBe(1)
        expect(dayDotCount(3)).toBe(3)
        expect(dayDotCount(9)).toBe(3)
        expect(dayDotCount(-2)).toBe(0)
        expect(dayDotCount(Number.NaN)).toBe(0)
        expect(dayDotCount(5, 2)).toBe(2)
    })

    it('keys capped counts by the visible cells only', () => {
        const cells = buildMonthGrid(2026, 11, 'UTC')
        const byDay = new Map<string, readonly string[]>([
            ['2026-12-15', ['a', 'b', 'c', 'd', 'e']],
            ['2026-12-16', ['a']],
            ['2027-05-01', ['outside']],
            ['2026-12-17', []],
        ])
        const counts = dotCountsForCells(cells, byDay)
        expect(counts.get('2026-12-15')).toBe(3)
        expect(counts.get('2026-12-16')).toBe(1)
        expect(counts.has('2027-05-01')).toBe(false)
        expect(counts.has('2026-12-17')).toBe(false)
        expect(counts.size).toBe(2)
    })

    it('agrees with the week strip keys', () => {
        const strip = buildWeekStrip('2026-12-15', 'UTC')
        const byDay = new Map<string, readonly number[]>([['2026-12-14', [1, 2]]])
        const counts = dotCountsForCells(strip, byDay)
        expect(counts.get('2026-12-14')).toBe(2)
        expect(counts.size).toBe(1)
    })
})
