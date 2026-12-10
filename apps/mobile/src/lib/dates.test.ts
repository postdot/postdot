import { describe, expect, it } from 'bun:test'

import { parseDateTimeInput, toDateTimeInputValue } from './dates'

const newYork = 'America/New_York'

describe('parseDateTimeInput', () => {
    it('parses the space-separated compose format in the project zone', () => {
        const parsed = parseDateTimeInput('2026-06-15 09:30', newYork)
        expect(typeof parsed).toBe('number')
        if (typeof parsed !== 'number') return
        expect(toDateTimeInputValue(parsed, newYork)).toBe('2026-06-15 09:30')
    })
    it('keeps DST gaps and overlaps distinct from invalid input', () => {
        expect(parseDateTimeInput('2026-03-08 02:30', newYork)).toBe('nonexistent')
        expect(parseDateTimeInput('2026-11-01 01:30', newYork)).toBe('ambiguous')
        expect(parseDateTimeInput('2026-13-01 09:30', newYork)).toBe('invalid')
        expect(parseDateTimeInput('garbage', newYork)).toBe('invalid')
    })
})
