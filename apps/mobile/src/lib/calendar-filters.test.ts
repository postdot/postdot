import { describe, expect, it } from 'bun:test'

import {
    applyCalendarFilters,
    calendarFilterMenu,
    calendarState,
    NO_CALENDAR_FILTERS,
    type CalendarFilters,
} from './calendar-filters'
import { takenOn } from './channel-occupancy'
import type { QueuePublication } from './queue'

const NOW = 1_000_000
const post = (id: string, more: Partial<QueuePublication> = {}) =>
    ({
        id,
        channelId: 'one',
        state: 'scheduled',
        deliveryMode: 'automatic',
        scheduledAt: NOW + 1,
        assigneeUserId: null,
        ...more,
    }) as QueuePublication

const byHand = post('hand', { deliveryMode: 'manual', scheduledAt: NOW - 1 })
const items = [
    post('later'),
    byHand,
    post('failed', { state: 'failed', channelId: 'two' }),
    post('mine', { state: 'draft', assigneeUserId: 'me' }),
]
const shown = (filters: Partial<CalendarFilters>, me: string | null = 'me') =>
    applyCalendarFilters(items, { ...NO_CALENDAR_FILTERS, ...filters }, me, NOW).map(({ id }) => id)

describe('narrowing the calendar', () => {
    it('calls a post by hand whose time has come something to look at, and a failure a failure', () => {
        expect(calendarState(byHand, NOW)).toBe('attention')
        expect(calendarState(items[2]!, NOW)).toBe('failed')
    })

    it('does not show canceled work as if it were still going out', () => {
        const canceled = post('canceled', { state: 'cancelled' })
        expect(applyCalendarFilters([canceled], NO_CALENDAR_FILTERS, null, NOW)).toEqual([])
    })

    it('joins values of one kind and crosses the kinds', () => {
        expect(shown({})).toHaveLength(4)
        expect(shown({ states: ['failed', 'attention'] })).toEqual(['hand', 'failed'])
        expect(shown({ states: ['failed', 'attention'], channelIds: ['two'] })).toEqual(['failed'])
        expect(shown({ assignedToMe: true })).toEqual(['mine'])
    })

    it('offers the states in view and those already chosen, and nothing of a team alone', () => {
        const menu = calendarFilterMenu({
            filters: { ...NO_CALENDAR_FILTERS, states: ['published'] },
            present: new Set(['failed']),
            catalog: { channels: [], tags: [], campaigns: null, teamProject: false },
            locale: 'en',
            say: key => key,
            onChange: () => undefined,
        })
        expect(menu.flat().map(({ id }) => id)).toEqual(['state:published', 'state:failed'])
    })
})

it('lists the time others take on the day and the channels in view, in order', () => {
    const noon = Date.UTC(2026, 0, 5, 12)
    const taken = [
        { channelId: 'one', at: noon + 60_000, project: null },
        { channelId: 'one', at: noon, project: null },
        { channelId: 'two', at: noon, project: null },
        { channelId: 'one', at: noon + 86_400_000, project: null },
    ]
    expect(takenOn(taken, '2026-01-05', 'UTC', ['one']).map(({ at }) => at)).toEqual([
        noon,
        noon + 60_000,
    ])
    expect(takenOn(taken, '2026-01-05', 'UTC', [])).toHaveLength(3)
})
