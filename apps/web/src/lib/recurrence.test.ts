import { describe, expect, it } from 'bun:test'

import { recurrenceRepeatDisabled } from './recurrence'

describe('recurrenceRepeatDisabled', () => {
    const pausedStored = { active: true, paused: true }

    it('locks repetition only for a saved scheduled occurrence that is paused', () => {
        expect(recurrenceRepeatDisabled('scheduled', pausedStored)).toBe(true)
    })

    it('leaves drafts, terminal states, missing and unpaused schedules switchable', () => {
        expect(recurrenceRepeatDisabled('draft', pausedStored)).toBe(false)
        expect(recurrenceRepeatDisabled('ready', pausedStored)).toBe(false)
        expect(recurrenceRepeatDisabled('failed', pausedStored)).toBe(false)
        expect(recurrenceRepeatDisabled('published', pausedStored)).toBe(false)
        expect(recurrenceRepeatDisabled('cancelled', pausedStored)).toBe(false)
        expect(recurrenceRepeatDisabled('scheduled', null)).toBe(false)
        expect(recurrenceRepeatDisabled('scheduled', undefined)).toBe(false)
        expect(recurrenceRepeatDisabled('scheduled', { active: false, paused: true })).toBe(false)
        // A saved resume (no longer paused) unlocks the switch again.
        expect(recurrenceRepeatDisabled('scheduled', { active: true, paused: false })).toBe(false)
    })
})
