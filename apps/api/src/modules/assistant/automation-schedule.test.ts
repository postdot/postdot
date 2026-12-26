import { describe, expect, test } from 'bun:test'

import {
    AutomationScheduleError,
    nextAutomationRunAt,
    validateAutomationSchedule,
} from './automation-schedule'

describe('automation schedule', () => {
    test('finds the next matching weekday at the wall-clock time in UTC', () => {
        const mondays = { daysOfWeek: [1], hour: 9, minute: 30, timeZone: 'UTC' }
        // Monday 2026-06-15 09:29 UTC → the same morning.
        expect(nextAutomationRunAt(mondays, Date.UTC(2026, 5, 15, 9, 29))).toBe(
            Date.UTC(2026, 5, 15, 9, 30)
        )
        // Exactly at the run instant → next week (strictly after).
        expect(nextAutomationRunAt(mondays, Date.UTC(2026, 5, 15, 9, 30))).toBe(
            Date.UTC(2026, 5, 22, 9, 30)
        )
        // Weekday-only schedules skip the weekend: Friday evening in Paris
        // (CEST, UTC+2) lands on Monday 09:00 Paris = 07:00 UTC.
        const weekdays = {
            daysOfWeek: [1, 2, 3, 4, 5],
            hour: 9,
            minute: 0,
            timeZone: 'Europe/Paris',
        }
        expect(nextAutomationRunAt(weekdays, Date.UTC(2026, 5, 12, 18, 0))).toBe(
            Date.UTC(2026, 5, 15, 7, 0)
        )
    })

    test('converts the wall-clock time from its own time zone', () => {
        // 09:00 in New York in June is EDT (UTC-4): 13:00 UTC.
        const schedule = { daysOfWeek: [1], hour: 9, minute: 0, timeZone: 'America/New_York' }
        expect(nextAutomationRunAt(schedule, Date.UTC(2026, 5, 14, 0, 0))).toBe(
            Date.UTC(2026, 5, 15, 13, 0)
        )
        // The same wall-clock time in January is EST (UTC-5): 14:00 UTC.
        // Monday 2026-01-05.
        expect(nextAutomationRunAt(schedule, Date.UTC(2026, 0, 4, 0, 0))).toBe(
            Date.UTC(2026, 0, 5, 14, 0)
        )
    })

    test('skips a spring-forward time that never occurs', () => {
        // Sunday 2026-03-08 in New York jumps 02:00 → 03:00, so 02:30 never
        // happens that day; the run lands Monday 02:30 EDT = 06:30 UTC.
        const daily = {
            daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
            hour: 2,
            minute: 30,
            timeZone: 'America/New_York',
        }
        expect(nextAutomationRunAt(daily, Date.UTC(2026, 2, 7, 12, 0))).toBe(
            Date.UTC(2026, 2, 9, 6, 30)
        )
        // A Sunday-only schedule must reach the Sunday after the gap.
        expect(nextAutomationRunAt({ ...daily, daysOfWeek: [0] }, Date.UTC(2026, 2, 7, 12))).toBe(
            Date.UTC(2026, 2, 15, 6, 30)
        )
        // A time after the jump on the same Sunday still runs: 09:00 EDT.
        const morning = { daysOfWeek: [0], hour: 9, minute: 0, timeZone: 'America/New_York' }
        expect(nextAutomationRunAt(morning, Date.UTC(2026, 2, 7, 12, 0))).toBe(
            Date.UTC(2026, 2, 8, 13, 0)
        )
    })

    test('resolves a fall-back repeated hour to its first occurrence', () => {
        // Sunday 2026-11-01 in New York repeats 01:30 (EDT then EST); the
        // first occurrence is 05:30 UTC.
        const schedule = { daysOfWeek: [0], hour: 1, minute: 30, timeZone: 'America/New_York' }
        expect(nextAutomationRunAt(schedule, Date.UTC(2026, 10, 1, 0, 0))).toBe(
            Date.UTC(2026, 10, 1, 5, 30)
        )
        const paris = { ...schedule, hour: 2, timeZone: 'Europe/Paris' }
        expect(nextAutomationRunAt(paris, Date.UTC(2026, 9, 24))).toBe(Date.UTC(2026, 9, 25, 0, 30))
        expect(nextAutomationRunAt(paris, Date.UTC(2026, 9, 25, 0, 30))).toBe(
            Date.UTC(2026, 10, 1, 1, 30)
        )
    })

    test('validates the schedule shape and time zone', () => {
        expect(
            validateAutomationSchedule({
                daysOfWeek: [5, 1, 1, 3],
                hour: 9,
                minute: 15,
                timeZone: 'Europe/Paris',
            })
        ).toEqual({ daysOfWeek: [1, 3, 5], hour: 9, minute: 15, timeZone: 'Europe/Paris' })
        expect(() =>
            validateAutomationSchedule({ daysOfWeek: [], hour: 9, minute: 0, timeZone: 'UTC' })
        ).toThrow(AutomationScheduleError)
        expect(() =>
            validateAutomationSchedule({ daysOfWeek: [7], hour: 9, minute: 0, timeZone: 'UTC' })
        ).toThrow(AutomationScheduleError)
        expect(() =>
            validateAutomationSchedule({ daysOfWeek: [1], hour: 24, minute: 0, timeZone: 'UTC' })
        ).toThrow(AutomationScheduleError)
        expect(() =>
            validateAutomationSchedule({
                daysOfWeek: [1],
                hour: 9,
                minute: 0,
                timeZone: 'Nowhere/Special',
            })
        ).toThrow(AutomationScheduleError)
        expect(() => validateAutomationSchedule('next monday')).toThrow(AutomationScheduleError)
    })
})
