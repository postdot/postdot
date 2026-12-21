import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'

import {
    groupPublicationCalendarEvents,
    isPublicationCalendarView,
    toPublicationCalendarEvents,
} from './publication-calendar-events'

function publication(
    id: string,
    scheduledAt: number | null,
    overrides: Partial<PublicationSummary> = {}
) {
    return {
        channelName: `${id} channel`,
        id,
        postTitle: `${id} title`,
        scheduledAt,
        state: 'scheduled',
        ...overrides,
    } as unknown as PublicationSummary
}

describe('publication calendar adapter', () => {
    test('accepts only the reading modes exposed by the project overview', () => {
        expect(['month', 'week', 'day', 'agenda'].every(isPublicationCalendarView)).toBe(true)
        expect(isPublicationCalendarView('days')).toBe(false)
        expect(isPublicationCalendarView('resource')).toBe(false)
        expect(isPublicationCalendarView(undefined)).toBe(false)
    })

    test('excludes unscheduled publications and preserves point-in-time events', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        const [event] = toPublicationCalendarEvents(
            [publication('scheduled', scheduledAt), publication('draft', null)],
            new Set()
        )

        expect(event).toMatchObject({
            end: new Date(scheduledAt),
            id: 'scheduled',
            start: new Date(scheduledAt),
        })
        expect(event?.data?.publication.id).toBe('scheduled')
        expect(event?.data?.due).toBe(false)
    })

    test('assigns state colors with attention taking precedence', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        const events = toPublicationCalendarEvents(
            [
                publication('published', scheduledAt, { state: 'published' }),
                publication('due', scheduledAt + 1, { state: 'scheduled' }),
                publication('failed', scheduledAt + 2, { state: 'failed' }),
            ],
            new Set(['due'])
        )

        expect(events.map(event => event.color)).toEqual([
            'var(--color-state-published)',
            'var(--color-state-attention)',
            'var(--color-state-failed)',
        ])
    })

    test('identifies an untitled text publication by its content rather than its channel', () => {
        const [event] = toPublicationCalendarEvents(
            [
                publication('untitled', Date.UTC(2026, 8, 19), {
                    postTitle: '   ',
                    sourceExcerpt: '  Release announcement  ',
                }),
            ],
            new Set()
        )
        expect(event?.title).toBe('Release announcement')
    })

    test('orders equal slots by the project channel order, not publication id', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        // The first channel in project order carries the later-sorting publication id.
        const events = toPublicationCalendarEvents(
            [
                publication('alpha', scheduledAt, { channelId: 'channel-b', createdAt: 1 }),
                publication('zulu', scheduledAt, { channelId: 'channel-a', createdAt: 2 }),
            ],
            new Set(),
            new Map([
                ['channel-a', 0],
                ['channel-b', 1],
            ])
        )

        expect(events.map(event => event.id)).toEqual(['zulu', 'alpha'])
    })

    test('breaks an equal-slot tie by creation order before publication id', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        const events = toPublicationCalendarEvents(
            [
                publication('alpha', scheduledAt, { channelId: 'channel-a', createdAt: 2 }),
                publication('zulu', scheduledAt, { channelId: 'channel-a', createdAt: 1 }),
            ],
            new Set(),
            new Map([['channel-a', 0]])
        )

        expect(events.map(event => event.id)).toEqual(['zulu', 'alpha'])
    })

    test('falls back to publication id only when slot, channel and creation all tie', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        const events = toPublicationCalendarEvents(
            [
                publication('zulu', scheduledAt, { channelId: 'channel-a', createdAt: 1 }),
                publication('alpha', scheduledAt, { channelId: 'channel-a', createdAt: 1 }),
            ],
            new Set(),
            new Map([['channel-a', 0]])
        )

        expect(events.map(event => event.id)).toEqual(['alpha', 'zulu'])
    })

    test('leads a grouped post sharing one slot with its first channel in project order', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        const events = groupPublicationCalendarEvents(
            toPublicationCalendarEvents(
                [
                    publication('aaa', scheduledAt, {
                        channelId: 'channel-b',
                        createdAt: 1,
                        postId: 'launch',
                    }),
                    publication('zzz', scheduledAt, {
                        channelId: 'channel-a',
                        createdAt: 2,
                        postId: 'launch',
                    }),
                ],
                new Set(),
                new Map([
                    ['channel-a', 0],
                    ['channel-b', 1],
                ])
            ),
            'UTC'
        )

        expect(events).toHaveLength(1)
        expect(events[0]?.id).toBe('zzz')
        expect(events[0]?.data?.publications.map(item => item.id)).toEqual(['zzz', 'aaa'])
    })

    test('shows a post sent to several channels once a day, led by its earliest channel', () => {
        const scheduledAt = Date.UTC(2026, 8, 12, 10, 30)
        const events = groupPublicationCalendarEvents(
            toPublicationCalendarEvents(
                [
                    publication('linkedin', scheduledAt, { postId: 'launch' }),
                    publication('bluesky', scheduledAt + 20_000, {
                        postId: 'launch',
                        state: 'failed',
                    }),
                    publication('later', scheduledAt + 3_600_000, { postId: 'launch' }),
                    publication('other', scheduledAt, { postId: 'other-post' }),
                ],
                new Set()
            ),
            'UTC'
        )

        // Week and day read a day column, not a minute: the same post is one block even when
        // its channels are an hour apart.
        expect(events).toHaveLength(2)
        const launch = events.find(event => event.id === 'linkedin')
        expect(launch?.start.getTime()).toBe(scheduledAt)
        expect(launch?.data?.publications.map(item => item.id)).toEqual([
            'linkedin',
            'bluesky',
            'later',
        ])
        expect(launch?.color).toBe('var(--color-state-failed)')
        expect(events.find(event => event.id === 'other')?.data?.publications).toHaveLength(1)
    })
    test('keeps one anchored card when a manual channel is marked published the next day', () => {
        // Issue #646: scheduled Jan 1 18:00, marked published Jan 2. The card stays on
        // Jan 1 with both channels; no second card appears on the confirmation day.
        const scheduledAt = Date.UTC(2026, 0, 1, 18, 0)
        const markedAt = Date.UTC(2026, 0, 2, 9, 0)
        const events = groupPublicationCalendarEvents(
            toPublicationCalendarEvents(
                [
                    publication('linkedin', scheduledAt, {
                        deliveryMode: 'automatic',
                        postId: 'launch',
                        publishedAt: scheduledAt,
                        state: 'published',
                    }),
                    publication('x', scheduledAt, {
                        deliveryMode: 'manual',
                        postId: 'launch',
                        publishedAt: markedAt,
                        state: 'published',
                    }),
                ],
                new Set()
            ),
            'UTC'
        )

        expect(events).toHaveLength(1)
        expect(events[0]?.start.getTime()).toBe(scheduledAt)
        expect(events[0]?.data?.publications.map(item => item.id)).toEqual(['linkedin', 'x'])
    })

    test('groups a post staggered across one civil day into a single entry led by its earliest channel', () => {
        const morning = Date.UTC(2026, 10, 16, 8, 0)
        const events = groupPublicationCalendarEvents(
            toPublicationCalendarEvents(
                [
                    publication('newsletter', morning, { postId: 'spring' }),
                    publication('digest', morning + 3_600_000, { postId: 'spring' }),
                    // 23:30 UTC is already the next day in Paris.
                    publication('late', Date.UTC(2026, 10, 16, 23, 30), { postId: 'spring' }),
                    publication('other', morning, { postId: 'other-post' }),
                ],
                new Set()
            ),
            'Europe/Paris'
        )

        expect(events).toHaveLength(3)
        const spring = events.find(event => event.id === 'newsletter')
        expect(spring?.start.getTime()).toBe(morning)
        expect(spring?.data?.publications.map(item => item.id)).toEqual(['newsletter', 'digest'])
        expect(events.some(event => event.id === 'late')).toBe(true)
    })
})
