import { expect, test } from 'bun:test'

import { viewPublicationDays, weekdayStyle, type PublicationDay } from './publication-days'

const month = (published: Readonly<Record<number, number>>): PublicationDay[] =>
    Array.from({ length: 30 }, (_, index) => ({
        date: `2026-12-${String(index + 1).padStart(2, '0')}`,
        published: published[index + 1] ?? 0,
        failed: 0,
        ambiguous: 0,
    }))

test('a month with one day of posts is drawn as its last week', () => {
    const view = viewPublicationDays(month({ 29: 5 }))!
    expect(view.days.map(day => day.date.slice(-2))).toEqual([
        '24',
        '25',
        '26',
        '27',
        '28',
        '29',
        '30',
    ])
    expect(view).toMatchObject({ named: true, active: 1, since: '2026-12-29', most: 5 })
})

test('it starts at the first post, with five dates when there are many days', () => {
    const view = viewPublicationDays(month({ 2: 1, 16: 3, 30: 2 }))!
    expect(view.days[0]!.date).toBe('2026-12-02')
    expect(view.named).toBe(false)
    expect(view.marks).toEqual([0, 7, 14, 21, 28])
    expect(view.days[view.busiest]!.date).toBe('2026-12-16')
})

test('nothing in the period draws nothing', () => {
    expect(viewPublicationDays(month({}))).toBeNull()
})

test.each([
    ['fr', 'short'],
    ['ur', 'short'],
    ['ar', 'narrow'],
    ['pt-PT', 'narrow'],
] as const)('the days of a week are named all alike in %s', (locale, style) => {
    const week = month({}).slice(0, 7)
    const short = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    expect(weekdayStyle(week, date => short.format(Date.parse(date)))).toBe(style)
})
