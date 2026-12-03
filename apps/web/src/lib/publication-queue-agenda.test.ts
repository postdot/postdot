import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'
import { agendaSections } from '@/lib/publication-queue'

const DAY = 86_400_000
// Wednesday 2 December 2026, 10:00 UTC.
const now = Date.UTC(2026, 11, 2, 10)

function publication(
    id: string,
    postId: string,
    state: PublicationSummary['state'],
    scheduledAt: number | null,
    extra: Partial<PublicationSummary> = {}
) {
    return {
        id,
        postId,
        state,
        scheduledAt,
        publishedAt: state === 'published' ? scheduledAt : null,
        deliveryMode: 'automatic',
        draftReviewState: 'compatible',
        ...extra,
    } as PublicationSummary
}

const ids = (sections: ReturnType<typeof agendaSections>) =>
    sections.map(section => [section.id, section.items.map(item => item.key)])

describe('queue agenda', () => {
    test('groups posts by when they happen, work needing a hand first', () => {
        const due = publication('due', 'p-due', 'scheduled', now - 60_000, {
            deliveryMode: 'manual',
        })
        const sections = agendaSections(
            [
                publication('later', 'p-later', 'scheduled', now + 9 * DAY),
                publication('week', 'p-week', 'scheduled', now + 3 * DAY),
                publication('tomorrow-b', 'p-tomorrow', 'scheduled', now + DAY + 3_600_000),
                publication('tomorrow-a', 'p-tomorrow', 'draft', null),
                publication('today', 'p-today', 'scheduled', now + 3_600_000),
                publication('draft', 'p-draft', 'draft', null),
                publication('done', 'p-done', 'published', now - DAY),
                due,
            ],
            'posts',
            'queue',
            new Set(['due']),
            'UTC',
            now
        )
        expect(ids(sections)).toEqual([
            ['attention', ['p-due']],
            ['today', ['p-today']],
            ['tomorrow', ['p-tomorrow']],
            // Wednesday + 3 days is Saturday: still this (Monday-first) week.
            ['week', ['p-week']],
            ['later', ['p-later']],
            ['unscheduled', ['p-draft']],
            ['published', ['p-done']],
        ])
        // A post is placed at its next delivery, with all its channels in one row.
        expect(sections[2]!.items[0]!.publications.map(item => item.id)).toEqual([
            'tomorrow-b',
            'tomorrow-a',
        ])
    })

    test('reads published history back in time and keeps edit orders as one list', () => {
        const history = [
            publication('a', 'a', 'published', now - 3 * DAY),
            publication('b', 'b', 'published', now - 3_600_000),
            publication('c', 'c', 'published', now - DAY),
        ]
        expect(
            ids(agendaSections(history, 'queue', 'scheduled_desc', new Set(), 'UTC', now))
        ).toEqual([
            ['today', ['b']],
            ['yesterday', ['c']],
            ['earlier', ['a']],
        ])
        expect(
            ids(agendaSections(history, 'queue', 'updated_desc', new Set(), 'UTC', now))
        ).toEqual([['all', ['a', 'b', 'c']]])
    })

    test('a list of work needing a hand has no heading of its own', () => {
        const failed = publication('f', 'f', 'failed', now - DAY)
        expect(ids(agendaSections([failed], 'queue', 'queue', new Set(), 'UTC', now))).toEqual([
            ['all', ['f']],
        ])
    })
})
