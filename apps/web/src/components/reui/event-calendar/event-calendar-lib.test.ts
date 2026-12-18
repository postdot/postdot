import { describe, expect, test } from 'bun:test'

import { getViewDateRange, stepDate } from '@/components/reui/event-calendar/event-calendar-lib'

const noonUtc = (isoDay: string) => new Date(`${isoDay}T12:00:00Z`)
const monthOpts = (calendar?: string) => ({
    timeZone: 'UTC',
    weekStartsOn: 1 as const,
    dayCount: 3,
    agendaDayCount: 30,
    fixedWeeks: true,
    ...(calendar === undefined ? {} : { calendar }),
})

describe('calendar-system month ranges', () => {
    test('the Persian month grid holds Esfand 1413, not March 2035', () => {
        const { activeRange, visibleRange } = getViewDateRange(
            'month',
            noonUtc('2035-03-10'),
            monthOpts('persian')
        )
        expect(activeRange.start.getTime()).toBe(Date.UTC(2035, 1, 20))
        expect(activeRange.end.getTime()).toBe(Date.UTC(2035, 2, 21))
        // Monday-aligned six weeks: 30 Bahman leads, Farvardin follows.
        expect(visibleRange.start.getTime()).toBe(Date.UTC(2035, 1, 19))
        expect(visibleRange.end.getTime()).toBe(Date.UTC(2035, 3, 2))
    })

    test('every cell in the Persian grid carries its true weekday', () => {
        const { visibleRange } = getViewDateRange(
            'month',
            noonUtc('2035-03-10'),
            monthOpts('persian')
        )
        const cells = Array.from(
            { length: 42 },
            (_, index) => visibleRange.start.getTime() + index * 86_400_000
        )
        for (const [index, cell] of cells.entries()) {
            expect(new Date(cell).getUTCDay()).toBe((1 + index) % 7)
        }
        // 1 Esfand falls on the Tuesday column; 29 Esfand closes the month.
        expect(new Date(cells[1] ?? 0).getUTCDate()).toBe(20)
        expect(new Date(cells[1] ?? 0).getUTCDay()).toBe(2)
        expect(new Date(cells[29] ?? 0).getTime()).toBe(Date.UTC(2035, 2, 20))
        expect(new Date(cells[30] ?? 0).getTime()).toBe(Date.UTC(2035, 2, 21))
    })

    test('month stepping crosses Nowruz in the Persian calendar', () => {
        const esfand = noonUtc('2026-02-20')
        const opts = { timeZone: 'UTC', dayCount: 3, agendaDayCount: 30, calendar: 'persian' }
        const farvardin = stepDate('month', esfand, 1, opts)
        expect(farvardin.getTime()).toBe(noonUtc('2026-03-21').getTime())
        expect(stepDate('month', farvardin, -1, opts).getTime()).toBe(esfand.getTime())
    })

    test('Gregorian month ranges and stepping are unchanged', () => {
        for (const calendar of [undefined, 'gregory']) {
            const { activeRange, visibleRange } = getViewDateRange(
                'month',
                noonUtc('2035-03-10'),
                monthOpts(calendar)
            )
            expect(activeRange.start.getTime()).toBe(Date.UTC(2035, 2, 1))
            expect(activeRange.end.getTime()).toBe(Date.UTC(2035, 3, 1))
            expect(visibleRange.start.getTime()).toBe(Date.UTC(2035, 1, 26))
            expect(visibleRange.end.getTime()).toBe(Date.UTC(2035, 3, 9))
        }
        const opts = { timeZone: 'UTC', dayCount: 3, agendaDayCount: 30 }
        const february = stepDate('month', noonUtc('2035-01-31'), 1, opts)
        expect(february.getTime()).toBe(noonUtc('2035-02-28').getTime())
        expect(stepDate('month', february, -1, opts).getTime()).toBe(
            noonUtc('2035-01-31').getTime()
        )
    })
})
