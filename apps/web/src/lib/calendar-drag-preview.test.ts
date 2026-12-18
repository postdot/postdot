import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'

import {
    cadenceMovePeriod,
    calendarMoveCadenceWarnings,
    calendarMoveSlotChannels,
    type CalendarCadenceRules,
} from './calendar-drag-preview'

function publication(
    id: string,
    channelId: string,
    scheduledAt: number | null,
    overrides: Partial<PublicationSummary> = {}
) {
    return {
        channelId,
        channelName: `${channelId} channel`,
        id,
        publishedAt: null,
        scheduledAt,
        state: 'scheduled',
        ...overrides,
    } as unknown as PublicationSummary
}

const DAY = 86_400_000
const MONDAY = Date.UTC(2026, 8, 7, 10, 0) // Monday, in UTC.

const mastodonRules: CalendarCadenceRules = {
    dailyMax: 2,
    slots: [{ minuteOfDay: 600, weekday: 1 }],
    timeZone: 'UTC',
    weeklyMax: null,
}

describe('calendar drag preview cadence', () => {
    test('names the daily breach a move would cause', () => {
        const member = publication('moving', 'mastodon', MONDAY)
        const publications = [
            member,
            publication('one', 'mastodon', MONDAY + DAY),
            publication('two', 'mastodon', MONDAY + DAY + 3_600_000),
        ]
        const warnings = calendarMoveCadenceWarnings({
            members: [member],
            publications,
            rulesByChannel: new Map([['mastodon', mastodonRules]]),
            shiftMs: DAY,
        })
        expect(warnings).toEqual([
            { channelId: 'mastodon', count: 3, maximum: 2, rule: 'daily_max' },
        ])
    })

    test('counts the week from its Monday in the channel zone', () => {
        expect(cadenceMovePeriod(MONDAY, 'UTC', 'weekly_max')).toBe('2026-09-07')
        expect(cadenceMovePeriod(MONDAY + 6 * DAY, 'UTC', 'weekly_max')).toBe('2026-09-07')
        expect(cadenceMovePeriod(MONDAY + 7 * DAY, 'UTC', 'weekly_max')).toBe('2026-09-14')
    })

    test('a planned member never counts and never warns', () => {
        const member = publication('planned', 'mastodon', MONDAY, { state: 'planned' })
        const publications = [
            member,
            publication('one', 'mastodon', MONDAY + DAY),
            publication('two', 'mastodon', MONDAY + DAY),
            publication('three', 'mastodon', MONDAY + DAY),
        ]
        expect(
            calendarMoveCadenceWarnings({
                members: [member],
                publications,
                rulesByChannel: new Map([['mastodon', mastodonRules]]),
                shiftMs: DAY,
            })
        ).toEqual([])
    })

    test('no warning while the destination day stays within the limit', () => {
        const member = publication('moving', 'mastodon', MONDAY)
        const publications = [member, publication('one', 'mastodon', MONDAY + DAY)]
        expect(
            calendarMoveCadenceWarnings({
                members: [member],
                publications,
                rulesByChannel: new Map([['mastodon', mastodonRules]]),
                shiftMs: DAY,
            })
        ).toEqual([])
    })
})

describe('calendar drag preview slots', () => {
    test('matches a queue slot at the proposed minute on its weekday', () => {
        const member = publication('moving', 'mastodon', MONDAY - DAY) // Sunday 10:00.
        expect(
            calendarMoveSlotChannels({
                members: [member],
                rulesByChannel: new Map([['mastodon', mastodonRules]]),
                shiftMs: DAY, // Lands Monday 10:00, the slot.
            })
        ).toEqual(['mastodon'])
        expect(
            calendarMoveSlotChannels({
                members: [member],
                rulesByChannel: new Map([['mastodon', mastodonRules]]),
                shiftMs: DAY + 3_600_000, //11:00 is not a slot.
            })
        ).toEqual([])
    })
})
