import { describe, expect, it } from 'bun:test'

import {
    civilFromPickerDate,
    civilFromTimestamp,
    civilFromWebInput,
    formatCivilDate,
    formatCivilTime,
    formatScheduledDateTime,
    parseDateTimeInput,
    pickerDateFromCivil,
    projectZoneSuffix,
    timestampFromCivil,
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

describe('civilFromTimestamp', () => {
    it('reads wall-clock parts in the given zone for picker seeding', () => {
        const winter = Date.UTC(2026, 0, 15, 8, 30)
        expect(civilFromTimestamp(winter, 'Europe/Paris')).toEqual({
            year: 2026,
            month: 1,
            day: 15,
            hour: 9,
            minute: 30,
        })
        expect(civilFromTimestamp(winter, 'UTC')).toEqual({
            year: 2026,
            month: 1,
            day: 15,
            hour: 8,
            minute: 30,
        })
    })
})

describe('reschedule picker conversion', () => {
    const civil = { year: 2026, month: 6, day: 15, hour: 9, minute: 30 }
    it('round-trips wall-clock parts through the UTC-anchored picker date', () => {
        expect(civilFromPickerDate(pickerDateFromCivil(civil))).toEqual(civil)
        const gap = { year: 2026, month: 3, day: 8, hour: 2, minute: 30 }
        expect(civilFromPickerDate(pickerDateFromCivil(gap))).toEqual(gap)
    })
    it('converts wall-clock parts to the project-zone instant for reschedule', () => {
        const parsed = timestampFromCivil(civil, newYork)
        expect(typeof parsed).toBe('number')
        if (typeof parsed !== 'number') return
        expect(toDateTimeInputValue(parsed, newYork)).toBe('2026-06-15 09:30')
        expect(timestampFromCivil({ ...civil, month: 3, day: 8, hour: 2 }, newYork)).toBe(
            'nonexistent'
        )
        expect(timestampFromCivil({ ...civil, month: 11, day: 1, hour: 1 }, newYork)).toBe(
            'ambiguous'
        )
    })
    it('keeps the current parts when the web picker input is empty', () => {
        expect(civilFromWebInput('', '', civil)).toEqual(civil)
        expect(civilFromWebInput('2026-03-08', '', civil)).toEqual({ ...civil, month: 3, day: 8 })
        expect(civilFromWebInput('', '14:05', civil)).toEqual({ ...civil, hour: 14, minute: 5 })
        expect(civilFromWebInput('garbage', 'nope', civil)).toEqual(civil)
    })
    it('formats picker values in the project zone with its suffix when offsets differ', () => {
        const winter = { year: 2026, month: 1, day: 15, hour: 9, minute: 30 }
        expect(formatCivilDate('en', winter, 'Europe/Paris', 'UTC')).toContain('2026')
        expect(formatCivilTime('en', winter, 'Europe/Paris', 'UTC')).toContain('09:30')
        expect(formatCivilTime('en', winter, 'Europe/Paris', 'UTC')).toContain('Europe/Paris')
        expect(formatCivilTime('en', winter, 'Europe/Paris', 'Europe/Berlin')).not.toContain(
            'Europe/Paris'
        )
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
