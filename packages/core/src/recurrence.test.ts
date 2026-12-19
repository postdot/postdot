import { describe, expect, it } from 'bun:test'

import { nextRecurrenceInstants, pickRecurrenceVariantIndex, zonedTimeToUtc } from './recurrence'

const dayMs = 86_400_000

describe('nextRecurrenceInstants', () => {
    it('steps an interval cadence from the anchor, strictly after the cursor', () => {
        const anchor = Date.UTC(2026, 0, 5, 9, 0)
        const instants = nextRecurrenceInstants({
            cadence: { kind: 'interval', intervalDays: 14 },
            anchorAt: anchor,
            afterAt: anchor,
            timeZone: 'UTC',
            count: 3,
            runCount: 0,
            maxRuns: null,
            endsAt: null,
        })
        expect(instants).toEqual([anchor + 14 * dayMs, anchor + 28 * dayMs, anchor + 42 * dayMs])

        // A cursor past one slot skips to the following cadence point.
        const later = nextRecurrenceInstants({
            cadence: { kind: 'interval', intervalDays: 14 },
            anchorAt: anchor,
            afterAt: anchor + 20 * dayMs,
            timeZone: 'UTC',
            count: 2,
            runCount: 0,
            maxRuns: null,
            endsAt: null,
        })
        expect(later).toEqual([anchor + 28 * dayMs, anchor + 42 * dayMs])
    })

    it('finds weekly slots in the project zone', () => {
        // 2026-01-05 is a Monday. The next Monday 09:00 in Europe/Paris is
        // 08:00 UTC (CET, UTC+1).
        const instants = nextRecurrenceInstants({
            cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
            anchorAt: Date.UTC(2026, 0, 5, 9, 0),
            afterAt: Date.UTC(2026, 0, 5, 9, 0),
            timeZone: 'Europe/Paris',
            count: 2,
            runCount: 0,
            maxRuns: null,
            endsAt: null,
        })
        expect(instants).toEqual([Date.UTC(2026, 0, 12, 8, 0), Date.UTC(2026, 0, 19, 8, 0)])
    })

    it('moves skipped times forward by the gap and uses the first repeated time', () => {
        expect(zonedTimeToUtc(2026, 3, 8, 2, 30, 'America/New_York')).toBe(
            Date.UTC(2026, 2, 8, 7, 30)
        )
        expect(zonedTimeToUtc(2026, 3, 29, 2, 30, 'Europe/Paris')).toBe(
            Date.UTC(2026, 2, 29, 1, 30)
        )
        expect(zonedTimeToUtc(2026, 10, 25, 2, 30, 'Europe/Paris')).toBe(
            Date.UTC(2026, 9, 25, 0, 30)
        )
    })

    it('keeps a weekday slot at the same wall time across spring forward', () => {
        // America/New_York springs forward on Sunday 2026-03-08 (02:00 -> 03:00).
        // EST (UTC-5) before, EDT (UTC-4) after: 09:00 local moves from 14:00
        // to 13:00 UTC while the wall time stays 09:00.
        const before = zonedTimeToUtc(2026, 3, 2, 9, 0, 'America/New_York')
        expect(before).toBe(Date.UTC(2026, 2, 2, 14, 0))
        const instants = nextRecurrenceInstants({
            cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
            anchorAt: before,
            afterAt: before,
            timeZone: 'America/New_York',
            count: 2,
            runCount: 1,
            maxRuns: null,
            endsAt: null,
        })
        expect(instants).toEqual([Date.UTC(2026, 2, 9, 13, 0), Date.UTC(2026, 2, 16, 13, 0)])
    })

    it('keeps a weekday slot at the same wall time across fall back', () => {
        // America/New_York falls back on Sunday 2026-11-01 (02:00 -> 01:00).
        // EDT (UTC-4) before, EST (UTC-5) after: 09:00 local moves from 13:00
        // to 14:00 UTC.
        const before = zonedTimeToUtc(2026, 10, 26, 9, 0, 'America/New_York')
        expect(before).toBe(Date.UTC(2026, 9, 26, 13, 0))
        const instants = nextRecurrenceInstants({
            cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
            anchorAt: before,
            afterAt: before,
            timeZone: 'America/New_York',
            count: 1,
            runCount: 1,
            maxRuns: null,
            endsAt: null,
        })
        expect(instants).toEqual([Date.UTC(2026, 10, 2, 14, 0)])
    })

    it('stops at maxRuns total occurrences and at endsAt, whichever comes first', () => {
        const anchor = Date.UTC(2026, 0, 5, 9, 0)
        const byRuns = nextRecurrenceInstants({
            cadence: { kind: 'interval', intervalDays: 7 },
            anchorAt: anchor,
            afterAt: anchor,
            timeZone: 'UTC',
            count: 3,
            runCount: 1,
            maxRuns: 3,
            endsAt: null,
        })
        // Current occurrence is #2 of 3, so exactly one successor remains.
        expect(byRuns).toEqual([anchor + 7 * dayMs])

        const byEnd = nextRecurrenceInstants({
            cadence: { kind: 'interval', intervalDays: 7 },
            anchorAt: anchor,
            afterAt: anchor,
            timeZone: 'UTC',
            count: 3,
            runCount: 0,
            maxRuns: null,
            endsAt: anchor + 20 * dayMs,
        })
        expect(byEnd).toEqual([anchor + 7 * dayMs, anchor + 14 * dayMs])

        const endFirst = nextRecurrenceInstants({
            cadence: { kind: 'interval', intervalDays: 7 },
            anchorAt: anchor,
            afterAt: anchor,
            timeZone: 'UTC',
            count: 3,
            runCount: 0,
            maxRuns: 10,
            endsAt: anchor + 10 * dayMs,
        })
        expect(endFirst).toEqual([anchor + 7 * dayMs])

        // An occurrence landing exactly on endsAt still runs; the web end
        // date input sends the end of that day, so the last day counts.
        const endExact = nextRecurrenceInstants({
            cadence: { kind: 'interval', intervalDays: 7 },
            anchorAt: anchor,
            afterAt: anchor,
            timeZone: 'UTC',
            count: 3,
            runCount: 0,
            maxRuns: null,
            endsAt: anchor + 14 * dayMs,
        })
        expect(endExact).toEqual([anchor + 7 * dayMs, anchor + 14 * dayMs])
    })
})

describe('pickRecurrenceVariantIndex', () => {
    it('rotates in order from the current variant', () => {
        const pick = (last: number | null) =>
            pickRecurrenceVariantIndex({
                variantCount: 3,
                rotation: 'ordered',
                lastVariantIndex: last,
            })
        expect(pick(null)).toBe(1)
        expect(pick(1)).toBe(2)
        expect(pick(2)).toBe(0)
    })

    it('shuffles without repeating the last variant', () => {
        const sequence = [0.99, 0.0, 0.5]
        let call = 0
        const picked = pickRecurrenceVariantIndex({
            variantCount: 3,
            rotation: 'shuffle',
            lastVariantIndex: 2,
            random: () => sequence[call++]!,
        })
        // First draw lands on the excluded index 2, the next draw wins.
        expect(picked).toBe(0)
        expect(
            pickRecurrenceVariantIndex({
                variantCount: 1,
                rotation: 'shuffle',
                lastVariantIndex: 0,
                random: () => 0,
            })
        ).toBe(0)
        expect(
            pickRecurrenceVariantIndex({
                variantCount: 0,
                rotation: 'ordered',
                lastVariantIndex: null,
            })
        ).toBeNull()
    })
})
