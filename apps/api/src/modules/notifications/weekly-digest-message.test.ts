// cspell:ignore منشورًا публикаций публикация publikacji Wochenrückblick Publié 公開済み
import { describe, expect, test } from 'bun:test'

import type { WeeklyDigestPayload } from '@postdot/core'

import { weeklyDigestMessage } from './weekly-digest-message'

const week = {
    from: Date.UTC(2026, 11, 14, 8),
    to: Date.UTC(2026, 11, 21, 8),
}
const nextWeek = { from: week.to, to: Date.UTC(2026, 11, 28, 8) }

function payload(overrides: Partial<WeeklyDigestPayload> = {}): WeeklyDigestPayload {
    return {
        projectId: 'project-1',
        projectName: 'Field notes',
        weekStart: '2026-12-21',
        timeZone: 'Europe/Paris',
        week,
        nextWeek,
        published: { total: 0, channels: [] },
        waiting: { failed: 0, ambiguous: 0, manualDue: 0 },
        planned: { scheduled: 0, toConfirm: 0 },
        topPosts: [],
        ...overrides,
    }
}

describe('weekly digest message', () => {
    test('a quiet week says so in one line, with no zero column', () => {
        const rendered = weeklyDigestMessage({ payload: payload(), locale: 'en' })
        expect(rendered.body).toBe('Nothing was published last week, and nothing is waiting.')
        expect(rendered.email.empty).toBe(
            'Nothing was published last week, and nothing is waiting.'
        )
        expect(rendered.email.sections).toEqual([])
    })

    test('one channel is named with its count', () => {
        const rendered = weeklyDigestMessage({
            payload: payload({
                published: {
                    total: 3,
                    channels: [{ channelId: 'c1', channelName: 'Mastodon', count: 3 }],
                },
            }),
            locale: 'en',
        })
        expect(rendered.body).toContain('Published: 3 posts')
        expect(rendered.body).toContain('Mastodon: 3')
        expect(rendered.email.sections[0]).toEqual({
            title: 'Published',
            lines: ['3 posts', 'Mastodon: 3'],
        })
    })

    test('many channels are counted once each, capped for the short channels', () => {
        const rendered = weeklyDigestMessage({
            payload: payload({
                published: {
                    total: 15,
                    channels: Array.from({ length: 6 }, (_, index) => ({
                        channelId: `c${index}`,
                        channelName: `Channel ${index}`,
                        count: index + 1,
                    })),
                },
            }),
            locale: 'en',
        })
        // The email keeps all six; the compact text stops after four so a push body still fits.
        expect(rendered.email.sections[0]?.lines).toHaveLength(7)
        const channelLines = rendered.body.split('\n').filter(line => line.startsWith('Channel '))
        expect(channelLines).toHaveLength(4)
    })

    test('the email carries the three best posts, the compact text the best one', () => {
        const topPosts = [
            { title: 'Week 50', channelName: 'Mastodon', label: 'likes' as const, value: 42 },
            { title: 'A quiet launch', channelName: 'X', label: 'likes' as const, value: 18 },
            {
                title: 'Notes on drafts',
                channelName: 'Bluesky',
                label: 'comments' as const,
                value: 7,
            },
        ]
        const rendered = weeklyDigestMessage({
            payload: payload({ published: { total: 3, channels: [] }, topPosts }),
            locale: 'en',
        })
        const best = rendered.email.sections.find(section => section.title === 'Best posts')
        expect(best?.lines).toEqual([
            'Week 50 — 42 likes',
            'A quiet launch — 18 likes',
            'Notes on drafts — 7 comments',
        ])
        expect(rendered.body.split('\n').filter(line => line.includes(' — '))).toEqual([
            'Week 50 — 42 likes',
        ])
    })

    test('waiting and next week are said only where there is something to say', () => {
        const rendered = weeklyDigestMessage({
            payload: payload({
                published: { total: 2, channels: [{ channelId: 'c', channelName: 'X', count: 2 }] },
                waiting: { failed: 1, ambiguous: 0, manualDue: 1 },
                planned: { scheduled: 3, toConfirm: 1 },
            }),
            locale: 'en',
        })
        expect(rendered.email.sections.map(section => section.title)).toEqual([
            'Published',
            'Waiting for you',
            'Next week',
            'Best posts',
        ])
        expect(rendered.body).toBe(
            [
                'Published: 2 posts',
                'X: 2',
                'Waiting for you',
                '1 failed',
                '1 to publish by hand',
                'Next week',
                '3 scheduled',
                '1 planned',
            ].join('\n')
        )
        expect(rendered.email.sections[2]?.lines).toEqual(['3 scheduled', '1 planned'])
    })

    test('says nothing is waiting rather than leaving the section blank', () => {
        const rendered = weeklyDigestMessage({
            payload: payload({
                published: { total: 1, channels: [{ channelId: 'c', channelName: 'X', count: 1 }] },
            }),
            locale: 'en',
        })
        const waiting = rendered.email.sections.find(section => section.title === 'Waiting for you')
        expect(waiting?.lines).toEqual(['Nothing is waiting'])
        expect(rendered.body).toContain('Waiting for you\nNothing is waiting')
    })

    test('writes Arabic digits and the Arabic calendar in Arabic', () => {
        const rendered = weeklyDigestMessage({
            payload: payload({
                published: {
                    total: 12,
                    channels: [{ channelId: 'c', channelName: 'Mastodon', count: 12 }],
                },
            }),
            locale: 'ar',
        })
        expect(rendered.body).toContain('١٢')
        expect(rendered.body).not.toContain('12')
        expect(rendered.email.range).toMatch(/[\u0660-\u0669]/)
        expect(rendered.body.split('\n')[0]).toContain('١٢ منشورًا')
    })

    test('uses Persian digits for Persian and Latin digits for Urdu', () => {
        const persian = weeklyDigestMessage({
            payload: payload({ published: { total: 5, channels: [] } }),
            locale: 'fa',
        })
        expect(persian.body).toContain('۵')
        const urdu = weeklyDigestMessage({
            payload: payload({ published: { total: 5, channels: [] } }),
            locale: 'ur',
        })
        expect(urdu.body).toContain('5')
        expect(urdu.body).not.toMatch(/[\u06f0-\u06f9]/)
    })

    test('follows the CLDR plural of the reader language', () => {
        const five = payload({ published: { total: 5, channels: [] } })
        expect(weeklyDigestMessage({ payload: five, locale: 'ru' }).body).toContain('5 публикаций')
        expect(weeklyDigestMessage({ payload: five, locale: 'pl' }).body).toContain('5 publikacji')
        const one = payload({ published: { total: 1, channels: [] } })
        expect(weeklyDigestMessage({ payload: one, locale: 'ru' }).body).toContain('1 публикация')
        expect(weeklyDigestMessage({ payload: one, locale: 'en' }).body).toContain('1 post')
    })

    test('addresses the German reader with Sie and names the project in the title', () => {
        const rendered = weeklyDigestMessage({
            payload: payload({ published: { total: 1, channels: [] } }),
            locale: 'de',
        })
        expect(rendered.title).toBe('Field notes — Wochenrückblick')
        expect(rendered.email.footer).toContain('Sie')
    })

    test('writes the label separator the reader language types', () => {
        const one = payload({ published: { total: 3, channels: [] } })
        expect(weeklyDigestMessage({ payload: one, locale: 'fr' }).body).toContain(
            'Publié : 3 publications'
        )
        expect(weeklyDigestMessage({ payload: one, locale: 'ja' }).body).toContain('公開済み：')
        expect(weeklyDigestMessage({ payload: one, locale: 'en' }).body).toContain(
            'Published: 3 posts'
        )
    })

    test('an unknown language reads as English rather than breaking', () => {
        const rendered = weeklyDigestMessage({ payload: payload(), locale: 'eo' })
        expect(rendered.title).toBe('Field notes — weekly digest')
    })
})
