import { describe, expect, it } from 'bun:test'

import { parseRecurrenceDraft, recurrenceDraftFor, recurrenceIsDirty } from './recurrence'

describe('parseRecurrenceDraft', () => {
    it('accepts a whole interval in range and an empty run cap', () => {
        expect(parseRecurrenceDraft({ enabled: true, intervalDays: '30', maxRuns: '' })).toEqual({
            ok: true,
            intervalDays: 30,
            maxRuns: null,
        })
        expect(parseRecurrenceDraft({ enabled: true, intervalDays: '7', maxRuns: '3' })).toEqual({
            ok: true,
            intervalDays: 7,
            maxRuns: 3,
        })
    })

    it('rejects intervals outside 7 to 365 whole days', () => {
        for (const intervalDays of ['6', '366', '1.5', 'soon', '']) {
            expect(parseRecurrenceDraft({ enabled: true, intervalDays, maxRuns: '' })).toEqual({
                ok: false,
                error: 'interval',
            })
        }
    })

    it('rejects a run cap below 1 or not whole, and ignores fields while off', () => {
        expect(parseRecurrenceDraft({ enabled: true, intervalDays: '30', maxRuns: '0' })).toEqual({
            ok: false,
            error: 'maxRuns',
        })
        expect(
            parseRecurrenceDraft({ enabled: false, intervalDays: 'soon', maxRuns: '0' })
        ).toEqual({ ok: true, intervalDays: undefined, maxRuns: undefined })
    })
})

describe('recurrenceDraftFor and recurrenceIsDirty', () => {
    it('starts from the stored recurrence, defaulting to 30 days off', () => {
        expect(recurrenceDraftFor(null)).toEqual({
            enabled: false,
            intervalDays: '30',
            maxRuns: '',
        })
        expect(
            recurrenceDraftFor({ intervalDays: 14, maxRuns: 4, runCount: 1, active: true })
        ).toEqual({ enabled: true, intervalDays: '14', maxRuns: '4' })
    })

    it('is dirty only when the parsed values differ from the stored ones', () => {
        const stored = { intervalDays: 14, maxRuns: 4, runCount: 1, active: true }
        expect(recurrenceIsDirty(stored, recurrenceDraftFor(stored))).toBe(false)
        expect(recurrenceIsDirty(stored, { enabled: true, intervalDays: '15', maxRuns: '4' })).toBe(
            true
        )
        expect(recurrenceIsDirty(stored, { enabled: false, intervalDays: '14', maxRuns: '' })).toBe(
            true
        )
        expect(recurrenceIsDirty(null, recurrenceDraftFor(null))).toBe(false)
    })
})
