import { describe, expect, it } from 'bun:test'

import {
    characterCounterState,
    composePrimaryAction,
    composeSecondaryAction,
    composeSubmitDisabled,
    formatCharacterCounter,
    formatScheduleSummary,
    resolvePreselectChannelIds,
    seedScheduleFromDay,
    tightestChannelLimit,
} from './compose-helpers'
import type { BodyTextConstraint } from './text-constraints'

function constraints(
    entries: Record<string, number | null>
): ReadonlyMap<string, BodyTextConstraint | null> {
    return new Map(Object.entries(entries).map(([id, limit]) => [id, { maxGraphemes: limit }]))
}

describe('tightestChannelLimit', () => {
    it('returns the smallest known limit across the selected channels', () => {
        const limits = constraints({ blog: 500, social: 280, news: 1000 })
        expect(tightestChannelLimit(new Set(['blog', 'social']), limits)).toBe(280)
        expect(tightestChannelLimit(new Set(['blog', 'social', 'news']), limits)).toBe(280)
    })

    it('ignores channels outside the selection and channels with no known limit', () => {
        const limits = constraints({ blog: 500, social: null })
        expect(tightestChannelLimit(new Set(['social']), limits)).toBeNull()
        expect(tightestChannelLimit(new Set(['blog', 'missing']), limits)).toBe(500)
        expect(tightestChannelLimit(new Set(), limits)).toBeNull()
    })
})

describe('characterCounterState', () => {
    it('warns near the limit and errors past it', () => {
        expect(characterCounterState(10, 500)).toBe('ok')
        expect(characterCounterState(480, 500)).toBe('warning')
        expect(characterCounterState(500, 500)).toBe('warning')
        expect(characterCounterState(501, 500)).toBe('over')
    })

    it('stays ok when no selected channel carries a limit', () => {
        expect(characterCounterState(10_000, null)).toBe('ok')
    })
})

describe('formatCharacterCounter', () => {
    it('shows the count against the tightest selected limit', () => {
        expect(formatCharacterCounter(36, 300, 'en')).toBe('36 / 300')
        expect(formatCharacterCounter(12, null, 'en')).toBe('12')
    })
    it('uses the locale digits for count and limit', () => {
        expect(formatCharacterCounter(36, 300, 'fa')).toBe('۳۶ / ۳۰۰')
    })
})

describe('compose primary and secondary actions', () => {
    it('makes schedule the primary action while a time is chosen', () => {
        expect(composePrimaryAction(true)).toBe('publish')
        expect(composeSecondaryAction(true)).toBe('draft')
    })

    it('makes save draft the primary action with no time chosen', () => {
        expect(composePrimaryAction(false)).toBe('draft')
        expect(composeSecondaryAction(false)).toBe('publish')
    })
})

describe('composeSubmitDisabled', () => {
    const ready = { busy: false, graphemeCount: 12, selectedCount: 1, tightestLimit: 500 }

    it('allows a ready post', () => {
        expect(composeSubmitDisabled(ready)).toBe(false)
    })

    it('blocks while busy, with no text, and with no channel selected', () => {
        expect(composeSubmitDisabled({ ...ready, busy: true })).toBe(true)
        expect(composeSubmitDisabled({ ...ready, graphemeCount: 0 })).toBe(true)
        expect(composeSubmitDisabled({ ...ready, selectedCount: 0 })).toBe(true)
    })

    it('blocks past the tightest limit but allows text at the limit', () => {
        expect(composeSubmitDisabled({ ...ready, graphemeCount: 500 })).toBe(false)
        expect(composeSubmitDisabled({ ...ready, graphemeCount: 501 })).toBe(true)
        expect(composeSubmitDisabled({ ...ready, graphemeCount: 501, tightestLimit: null })).toBe(
            false
        )
    })
})

describe('formatScheduleSummary', () => {
    const civil = { year: 2026, month: 12, day: 18, hour: 9, minute: 30 }

    it('shows the chosen date and time in the project zone', () => {
        const summary = formatScheduleSummary('en', civil, 'UTC', 'UTC')
        expect(summary).toContain('Dec 18')
        expect(summary).toContain('09:30')
    })

    it('still shows the chosen parts for a time in a DST gap', () => {
        // 2026-03-08 02:30 does not exist in America/New_York (spring forward).
        const gap = { year: 2026, month: 3, day: 8, hour: 2, minute: 30 }
        const summary = formatScheduleSummary('en', gap, 'America/New_York', 'America/New_York')
        expect(summary).toContain('March 8, 2026')
        expect(summary).toContain('02:30')
    })
})

describe('seedScheduleFromDay', () => {
    // 2026-12-15 08:00 UTC.
    const now = Date.UTC(2026, 11, 15, 8, 0)

    it('opens a day still ahead on the ordinary publishing hour', () => {
        expect(seedScheduleFromDay('2026-12-20', now, 'UTC')).toEqual({
            year: 2026,
            month: 12,
            day: 20,
            hour: 9,
            minute: 0,
        })
    })

    it('falls back to the next full hour once 09:00 has passed', () => {
        const late = Date.UTC(2026, 11, 15, 21, 30)
        expect(seedScheduleFromDay('2026-12-15', late, 'UTC')).toEqual({
            year: 2026,
            month: 12,
            day: 15,
            hour: 23,
            minute: 0,
        })
    })

    it('keeps the composer default for a key that is not a real day', () => {
        expect(seedScheduleFromDay('', now, 'UTC')).toBeNull()
        expect(seedScheduleFromDay('2026-02-30', now, 'UTC')).toBeNull()
        expect(seedScheduleFromDay('tomorrow', now, 'UTC')).toBeNull()
    })
})

describe('resolvePreselectChannelIds', () => {
    const available = ['ch-a', 'ch-b', 'ch-c']

    it('preselects the channel the composer was opened from', () => {
        expect(
            resolvePreselectChannelIds({
                availableIds: available,
                initialChannelId: 'ch-b',
                storedChannelIds: ['ch-a'],
            })
        ).toEqual(['ch-b'])
    })

    it('falls back to the last-used selection that still exists', () => {
        expect(
            resolvePreselectChannelIds({
                availableIds: available,
                initialChannelId: null,
                storedChannelIds: ['ch-a', 'ch-gone', 'ch-a', 'ch-c'],
            })
        ).toEqual(['ch-a', 'ch-c'])
        expect(
            resolvePreselectChannelIds({
                availableIds: available,
                initialChannelId: 'ch-gone',
                storedChannelIds: ['ch-b'],
            })
        ).toEqual(['ch-b'])
    })

    it('preselects nothing without an origin channel or a stored selection', () => {
        expect(
            resolvePreselectChannelIds({
                availableIds: available,
                initialChannelId: null,
                storedChannelIds: null,
            })
        ).toEqual([])
        expect(
            resolvePreselectChannelIds({
                availableIds: available,
                initialChannelId: null,
                storedChannelIds: [],
            })
        ).toEqual([])
    })
})
