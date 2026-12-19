import { describe, expect, it } from 'bun:test'

import { parseRecurrenceDraft, recurrenceDraftFor, recurrenceIsDirty } from './recurrence'

describe('parseRecurrenceDraft', () => {
    it('accepts a whole interval in range and an empty run cap', () => {
        expect(
            parseRecurrenceDraft({ enabled: true, intervalDays: '30', maxRuns: '', paused: false })
        ).toEqual({
            ok: true,
            intervalDays: 30,
            maxRuns: null,
            paused: false,
        })
        expect(
            parseRecurrenceDraft({ enabled: true, intervalDays: '7', maxRuns: '3', paused: true })
        ).toEqual({
            ok: true,
            intervalDays: 7,
            maxRuns: 3,
            paused: true,
        })
    })

    it('rejects intervals outside 7 to 365 whole days', () => {
        for (const intervalDays of ['6', '366', '1.5', 'soon', '']) {
            expect(
                parseRecurrenceDraft({ enabled: true, intervalDays, maxRuns: '', paused: false })
            ).toEqual({
                ok: false,
                error: 'interval',
            })
        }
    })

    it('rejects a run cap below 1 or not whole, and ignores fields while off', () => {
        expect(
            parseRecurrenceDraft({ enabled: true, intervalDays: '30', maxRuns: '0', paused: false })
        ).toEqual({
            ok: false,
            error: 'maxRuns',
        })
        expect(
            parseRecurrenceDraft({
                enabled: false,
                intervalDays: 'soon',
                maxRuns: '0',
                paused: true,
            })
        ).toEqual({ ok: true, paused: true })
    })

    it('keeps only pause and the cap for a weekday cadence', () => {
        expect(
            parseRecurrenceDraft(
                { enabled: true, intervalDays: 'soon', maxRuns: '', paused: true },
                'weekday'
            )
        ).toEqual({ ok: true, maxRuns: null, paused: true })
    })
})

describe('recurrenceDraftFor and recurrenceIsDirty', () => {
    const intervalStored = {
        cadence: { kind: 'interval', intervalDays: 14 } as const,
        maxRuns: 4,
        endsAt: null,
        paused: false,
        runCount: 1,
        active: true,
    }
    const weekdayStored = {
        cadence: { kind: 'weekday', weekday: 1, time: '09:00' } as const,
        maxRuns: null,
        endsAt: null,
        paused: true,
        runCount: 2,
        active: true,
    }

    it('starts from the stored recurrence, defaulting to 30 days off', () => {
        expect(recurrenceDraftFor(null)).toEqual({
            enabled: false,
            intervalDays: '30',
            maxRuns: '',
            paused: false,
        })
        expect(recurrenceDraftFor(intervalStored)).toEqual({
            enabled: true,
            intervalDays: '14',
            maxRuns: '4',
            paused: false,
        })
        expect(recurrenceDraftFor(weekdayStored)).toEqual({
            enabled: true,
            intervalDays: '30',
            maxRuns: '',
            paused: true,
        })
    })

    it('is dirty only when the parsed values differ from the stored ones', () => {
        expect(recurrenceIsDirty(intervalStored, recurrenceDraftFor(intervalStored))).toBe(false)
        expect(
            recurrenceIsDirty(intervalStored, {
                enabled: true,
                intervalDays: '15',
                maxRuns: '4',
                paused: false,
            })
        ).toBe(true)
        expect(
            recurrenceIsDirty(intervalStored, {
                enabled: false,
                intervalDays: '14',
                maxRuns: '',
                paused: false,
            })
        ).toBe(true)
        expect(recurrenceIsDirty(null, recurrenceDraftFor(null))).toBe(false)
        // A weekday cadence is untouched by the interval field; pausing is the edit.
        expect(recurrenceIsDirty(weekdayStored, recurrenceDraftFor(weekdayStored))).toBe(false)
        expect(
            recurrenceIsDirty(weekdayStored, {
                ...recurrenceDraftFor(weekdayStored),
                paused: false,
            })
        ).toBe(true)
    })
})
