import { describe, expect, it } from 'bun:test'

import {
    formatScheduledDateTime,
    parseDateTimeInput,
    projectZoneSuffix,
    toDateTimeInputValue,
} from './dates'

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

describe('projectZoneSuffix', () => {
    const winter = Date.UTC(2026, 0, 15, 12)
    it('labels the project zone when its offset differs from the viewer zone', () => {
        expect(projectZoneSuffix(winter, 'Europe/Paris', 'UTC')).toBe(' · Europe/Paris')
        expect(formatScheduledDateTime('en', winter, 'Europe/Paris', 'UTC')).toContain(
            'Europe/Paris'
        )
    })
    it('stays unlabelled for the same zone and for equal offsets under another name', () => {
        expect(projectZoneSuffix(winter, 'Europe/Paris', 'Europe/Paris')).toBe('')
        expect(projectZoneSuffix(winter, 'Europe/Paris', 'Europe/Berlin')).toBe('')
    })
})
