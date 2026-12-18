import { describe, expect, test } from 'bun:test'

import { composerScheduleFor, freeSlotOwners, nextQuarterHour } from './composer-schedule'
import { getZonedDateTimeParts, parseDateTimeLocal } from './date-time'

function wallClock(value: string, timeZone: string) {
    const parsed = parseDateTimeLocal(value, timeZone)
    if (typeof parsed !== 'number') throw new Error(`${value} is not a readable time`)
    const parts = getZonedDateTimeParts(parsed, timeZone)
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`
}

function civilDay(value: string) {
    return value.slice(0, 10)
}

describe('a composer never proposes a time that passed', () => {
    test('rounds up to the next quarter hour', () => {
        const now = Date.UTC(2026, 11, 17, 11, 7, 30)
        const proposed = nextQuarterHour('UTC', now)

        expect(proposed).toBe('2026-12-17T11:15')
        expect(parseDateTimeLocal(proposed, 'UTC')).toBeGreaterThan(now)
    })

    test('a quarter hour already running moves to the next one', () => {
        const now = Date.UTC(2026, 11, 17, 11, 15)
        const proposed = nextQuarterHour('UTC', now)

        expect(proposed).toBe('2026-12-17T11:30')
        expect(parseDateTimeLocal(proposed, 'UTC')).toBeGreaterThan(now)
    })

    test('keeps the quarter hour on a :30 zone clock', () => {
        // 16:50 in Kolkata is 11:20 UTC; the next quarter hour there is 17:00,
        // which is 11:30 UTC, not the UTC quarter hour 11:30 read back as 17:00.
        const now = Date.UTC(2026, 11, 17, 11, 20)
        const proposed = nextQuarterHour('Asia/Kolkata', now)

        expect(wallClock(proposed, 'Asia/Kolkata')).toBe('17:00')
        expect(parseDateTimeLocal(proposed, 'Asia/Kolkata')).toBe(Date.UTC(2026, 11, 17, 11, 30))
    })

    test('steps past an hour the spring transition skips', () => {
        // New York jumps from 01:59 to 03:00 on 8 March 2026; a proposal in that
        // gap moves to a wall time that exists.
        const now = Date.UTC(2026, 2, 8, 6, 50)
        const proposed = nextQuarterHour('America/New_York', now)

        expect(typeof parseDateTimeLocal(proposed, 'America/New_York')).toBe('number')
        expect(wallClock(proposed, 'America/New_York')).toBe('03:00')
    })

    test('a calendar day whose nine o’clock has passed is replaced', () => {
        const now = Date.UTC(2026, 11, 17, 11, 0)
        const proposed = composerScheduleFor({ calendarDate: '2026-12-17', timeZone: 'UTC', now })

        expect(proposed).toBe('2026-12-17T11:15')
        expect(parseDateTimeLocal(proposed, 'UTC')).toBeGreaterThan(now)
    })

    test('the same calendar day a week ahead keeps its nine o’clock', () => {
        const now = Date.UTC(2026, 11, 17, 11, 0)
        const proposed = composerScheduleFor({ calendarDate: '2026-12-24', timeZone: 'UTC', now })

        expect(proposed).toBe('2026-12-24T09:00')
    })

    test('a time the calendar handed over stands, even after it passed', () => {
        const now = Date.UTC(2026, 11, 17, 11, 0)
        // The week view's empty slot carries its own midnight; the person asked for that
        // moment, so the composer shows it rather than moving the day under the tap.
        expect(
            composerScheduleFor({
                calendarDate: '2026-12-14',
                calendarTime: '00:00',
                timeZone: 'UTC',
                now,
            })
        ).toBe('2026-12-14T00:00')
        // A month cell sends the first slot of its day; that slot is a choice too.
        expect(
            composerScheduleFor({
                calendarDate: '2026-12-17',
                calendarTime: '09:00',
                freeSlotAt: Date.UTC(2026, 11, 21, 9, 0),
                timeZone: 'UTC',
                now,
            })
        ).toBe('2026-12-17T09:00')
    })

    test('a free queue slot stands in front of the quarter hour', () => {
        const now = Date.UTC(2026, 11, 17, 11, 0)
        const freeSlotAt = Date.UTC(2026, 11, 21, 9, 0)
        const proposed = composerScheduleFor({
            calendarDate: '2026-12-17',
            freeSlotAt,
            timeZone: 'UTC',
            now,
        })

        expect(proposed).toBe('2026-12-21T09:00')
        expect(civilDay(proposed)).toBe('2026-12-21')
    })

    test('a free slot that already passed is not proposed either', () => {
        const now = Date.UTC(2026, 11, 17, 11, 0)
        const proposed = composerScheduleFor({
            calendarDate: '2026-12-17',
            freeSlotAt: Date.UTC(2026, 11, 17, 10, 0),
            timeZone: 'UTC',
            now,
        })

        expect(proposed).toBe('2026-12-17T11:15')
    })

    test('the project zone decides the day, not the browser’s', () => {
        // 23:30 UTC is already 18 December in Tokyo, so a date carried in from
        // the calendar reads its nine o'clock against that day.
        const now = Date.UTC(2026, 11, 17, 23, 30)
        const proposed = composerScheduleFor({
            calendarDate: '2026-12-18',
            timeZone: 'Asia/Tokyo',
            now,
        })

        expect(civilDay(proposed)).toBe('2026-12-18')
        expect(parseDateTimeLocal(proposed, 'Asia/Tokyo')).toBeGreaterThan(now)
    })
})

describe('a free slot names whose queue it is', () => {
    const mondayNineUtc = {
        channelId: 'linkedin',
        name: 'Field Notes on LinkedIn',
        timeZone: 'UTC',
        slots: [{ weekday: 1, minuteOfDay: 9 * 60 }],
    }
    const tuesdayTenParis = {
        channelId: 'mastodon',
        name: 'Field Notes on Mastodon',
        timeZone: 'Europe/Paris',
        slots: [{ weekday: 2, minuteOfDay: 10 * 60 }],
    }
    const noSlots = {
        channelId: 'dispatch',
        name: 'Field Notes Dispatch',
        timeZone: 'UTC',
        slots: [],
    }

    test('names the channel whose posting time the slot is', () => {
        const owners = freeSlotOwners({
            at: Date.UTC(2026, 11, 21, 9, 0),
            channels: [mondayNineUtc, tuesdayTenParis, noSlots],
        })

        expect(owners.map(channel => channel.name)).toEqual(['Field Notes on LinkedIn'])
    })

    test('reads each channel’s own zone', () => {
        // 09:00 UTC on a Tuesday is 10:00 in Paris in December.
        const owners = freeSlotOwners({
            at: Date.UTC(2026, 11, 22, 9, 0),
            channels: [mondayNineUtc, tuesdayTenParis, noSlots],
        })

        expect(owners.map(channel => channel.name)).toEqual(['Field Notes on Mastodon'])
    })

    test('names every channel that shares the slot', () => {
        const shared = { ...mondayNineUtc, channelId: 'bluesky', name: 'Field Notes on Bluesky' }
        const owners = freeSlotOwners({
            at: Date.UTC(2026, 11, 21, 9, 0),
            channels: [mondayNineUtc, shared],
        })

        expect(owners.map(channel => channel.name)).toEqual([
            'Field Notes on LinkedIn',
            'Field Notes on Bluesky',
        ])
    })

    test('names nobody when the instant is no weekly slot', () => {
        const owners = freeSlotOwners({
            at: Date.UTC(2026, 11, 21, 9, 30),
            channels: [mondayNineUtc, noSlots],
        })

        expect(owners).toEqual([])
    })
})
