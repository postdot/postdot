import { describe, expect, test } from 'bun:test'

import { formatAssistantLocalTime, parseAssistantLocalTime } from './assistant-local-time'

describe('local times for the assistant', () => {
    test('reads a time in the project zone, winter and summer', () => {
        expect(parseAssistantLocalTime('2026-11-25 10:00', 'Europe/Paris')).toBe(
            Date.UTC(2026, 10, 25, 9, 0)
        )
        expect(parseAssistantLocalTime('2026-07-01T10:00', 'Europe/Paris')).toBe(
            Date.UTC(2026, 6, 1, 8, 0)
        )
        expect(parseAssistantLocalTime('2026-11-25 10:00', 'America/New_York')).toBe(
            Date.UTC(2026, 10, 25, 15, 0)
        )
        expect(parseAssistantLocalTime('2026-11-25 10:00', 'UTC')).toBe(
            Date.UTC(2026, 10, 25, 10, 0)
        )
    })

    test('round-trips through the formatted form', () => {
        const time = parseAssistantLocalTime('2027-03-28 09:30', 'Europe/Paris')!
        expect(formatAssistantLocalTime(time, 'Europe/Paris')).toBe('2027-03-28 09:30')
        expect(formatAssistantLocalTime(Date.UTC(2026, 10, 25, 9, 0), 'Asia/Tokyo')).toBe(
            '2026-11-25 18:00'
        )
    })

    test('a time skipped by the spring change moves to the first valid minute', () => {
        // Paris skips 02:00 to 03:00 on 2027-03-28.
        const time = parseAssistantLocalTime('2027-03-28 02:30', 'Europe/Paris')!
        expect(formatAssistantLocalTime(time, 'Europe/Paris')).toBe('2027-03-28 03:30')
    })

    test('refuses what is not a time', () => {
        for (const text of [
            'tomorrow 10:00',
            '2026-02-30 10:00',
            '2026-11-25 24:00',
            '2026-13-01 10:00',
        ])
            expect(parseAssistantLocalTime(text, 'Europe/Paris')).toBeNull()
    })
})
