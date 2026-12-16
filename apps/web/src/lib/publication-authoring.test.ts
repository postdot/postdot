import { describe, expect, test } from 'bun:test'

import {
    calendarDateTimeLocal,
    createPublicationTarget,
    isPastSchedule,
    movePastScheduledSlots,
    nextScheduleSlot,
    parseCalendarDate,
    parseCalendarTime,
} from './publication-authoring'

describe('publication authoring date context', () => {
    test('accepts valid civil calendar dates', () => {
        expect(parseCalendarDate('2026-09-05')).toBe('2026-09-05')
        expect(parseCalendarDate('2024-02-29')).toBe('2024-02-29')
    })

    test('rejects malformed and impossible calendar dates', () => {
        expect(parseCalendarDate('2026-9-05')).toBeUndefined()
        expect(parseCalendarDate('2026-02-29')).toBeUndefined()
        expect(parseCalendarDate('2026-04-31')).toBeUndefined()
        expect(parseCalendarDate(null)).toBeUndefined()
    })

    test('uses the selected calendar date for the initial target schedule', () => {
        expect(calendarDateTimeLocal('2026-09-05')).toBe('2026-09-05T09:00')
        expect(calendarDateTimeLocal('2026-09-05', '16:30')).toBe('2026-09-05T16:30')
        expect(
            createPublicationTarget('channel-1', 'America/New_York', '2026-09-05').scheduledAt
        ).toBe('2026-09-05T09:00')
    })

    test('moves a recovered slot that has passed, keeping its clock time', () => {
        const now = Date.UTC(2026, 11, 9, 22, 40)
        const targets = [
            { id: 'past', scheduledAt: '2026-12-09T16:00' },
            { id: 'future', scheduledAt: '2026-12-10T09:00' },
            { id: 'empty', scheduledAt: '' },
        ]

        const moved = movePastScheduledSlots(targets, '2026-12-09T16:00', 'UTC', now)

        expect(moved.moved).toBe(true)
        expect(moved.targets[0]!.scheduledAt).toBe('2026-12-10T16:00')
        expect(moved.targets[1]).toBe(targets[1])
        expect(moved.targets[2]).toBe(targets[2])
        expect(moved.defaultScheduledAt).toBe('2026-12-10T16:00')
    })

    test('moves each past channel time independently', () => {
        const now = Date.UTC(2026, 11, 9, 22, 40)
        const targets = [
            { id: 'morning', scheduledAt: '2026-12-09T09:00' },
            { id: 'midday', scheduledAt: '2026-12-09T12:00' },
            { id: 'evening', scheduledAt: '2026-12-09T18:00' },
        ]

        const moved = movePastScheduledSlots(targets, '2026-12-09T09:00', 'UTC', now)

        expect(moved.targets.map(target => target.scheduledAt)).toEqual([
            '2026-12-10T09:00',
            '2026-12-10T12:00',
            '2026-12-10T18:00',
        ])
    })

    test('skips the doubled fall-back hour and skipped spring hour', () => {
        expect(nextScheduleSlot('Europe/Paris', Date.parse('2026-10-24T23:30:00Z'))).toBe(
            '2026-10-25T03:00'
        )
        expect(nextScheduleSlot('Europe/Paris', Date.parse('2026-03-28T23:30:00Z'))).toBe(
            '2026-03-29T03:00'
        )
        expect(nextScheduleSlot('Europe/Paris', Date.parse('2026-03-29T00:30:00Z'))).toBe(
            '2026-03-29T04:00'
        )
        expect(nextScheduleSlot('America/New_York', Date.parse('2026-11-01T04:30:00Z'))).toBe(
            '2026-11-01T02:00'
        )
        expect(nextScheduleSlot('Australia/Adelaide', Date.parse('2026-04-04T14:45:00Z'))).toBe(
            '2026-04-05T03:30'
        )
    })

    test('moves an ambiguous recovered slot to the next valid day', () => {
        const now = Date.parse('2026-10-24T23:30:00Z')
        const moved = movePastScheduledSlots(
            [{ id: 'doubled', scheduledAt: '2026-10-25T02:00' }],
            '2026-10-24T09:00',
            'Europe/Paris',
            now
        )

        expect(moved.moved).toBe(true)
        expect(moved.targets[0]!.scheduledAt).toBe('2026-10-26T02:00')
        expect(moved.defaultScheduledAt).toBe('2026-10-25T09:00')
    })

    test('keeps recovered slots that are still ahead', () => {
        const now = Date.UTC(2026, 11, 9, 10, 15)
        const targets = [{ id: 'soon', scheduledAt: '2026-12-09T16:00' }]

        const moved = movePastScheduledSlots(targets, '2026-12-09T16:00', 'UTC', now)

        expect(moved.moved).toBe(false)
        expect(moved.targets[0]).toBe(targets[0])
        expect(moved.defaultScheduledAt).toBe('2026-12-09T16:00')
        expect(nextScheduleSlot('UTC', now)).toBe('2026-12-09T12:00')
    })

    test('refuses a clock time today that has already passed', () => {
        const now = Date.UTC(2026, 11, 9, 16, 30)
        // QA1A-18: days in the past were disabled, a past clock time today was not.
        expect(isPastSchedule('2026-12-09T08:00', 'UTC', now)).toBe(true)
        expect(isPastSchedule('2026-12-09T16:29', 'UTC', now)).toBe(true)
        expect(isPastSchedule('2026-12-09T16:30', 'UTC', now)).toBe(false)
        expect(isPastSchedule('2026-12-09T17:00', 'UTC', now)).toBe(false)
        expect(isPastSchedule('2026-12-10T08:00', 'UTC', now)).toBe(false)
    })

    test('reads the past in the project zone, not the machine zone', () => {
        // 2026-12-09T16:30Z is 08:30 in Los Angeles, so 09:00 local is still ahead there.
        const now = Date.UTC(2026, 11, 9, 16, 30)
        expect(isPastSchedule('2026-12-09T09:00', 'America/Los_Angeles', now)).toBe(false)
        expect(isPastSchedule('2026-12-09T07:00', 'America/Los_Angeles', now)).toBe(true)
        expect(isPastSchedule('2026-12-09T09:00', 'Europe/Paris', now)).toBe(true)
    })

    test('leaves empty and unreadable slots to the picker own message', () => {
        const now = Date.UTC(2026, 11, 9, 16, 30)
        expect(isPastSchedule('', 'UTC', now)).toBe(false)
        expect(isPastSchedule('not a time', 'UTC', now)).toBe(false)
    })

    test('accepts only canonical hour and minute values from calendar links', () => {
        expect(parseCalendarTime('00:00')).toBe('00:00')
        expect(parseCalendarTime('23:59')).toBe('23:59')
        expect(parseCalendarTime('9:00')).toBeUndefined()
        expect(parseCalendarTime('24:00')).toBeUndefined()
    })
})
