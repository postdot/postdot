import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'
import { agendaSections, queueRowState } from '@/lib/publication-queue'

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

// Audit Q2: a row leads with one state word, so a post fanned out to several channels does
// not hide the channel that failed behind the ones that are fine.
describe('queue row state', () => {
    test('leads with the work that needs a hand, whatever its position', () => {
        expect(
            queueRowState(
                [
                    publication('s1', 'p', 'scheduled', now + DAY),
                    publication('s2', 'p', 'scheduled', now + DAY),
                    publication('f', 'p', 'failed', now + DAY),
                ],
                new Set()
            )
        ).toBe('failed')
        expect(
            queueRowState(
                [
                    publication('s', 'p', 'scheduled', now + DAY),
                    publication('d', 'p', 'draft', null),
                ],
                new Set()
            )
        ).toBe('scheduled')
    })

    // QA N3: confirming one channel of four used to move the whole post to Scheduled while the
    // other three still said Planned, and would never publish.
    test('keeps a post planned while one of its channels still waits for a confirmation', () => {
        const planned = (id: string) => publication(id, 'p', 'planned', now + DAY)

        expect(
            queueRowState(
                [
                    publication('confirmed', 'p', 'scheduled', now + DAY),
                    planned('a'),
                    planned('b'),
                    planned('c'),
                ],
                new Set()
            )
        ).toBe('planned')
        expect(queueRowState([planned('a'), planned('b')], new Set())).toBe('planned')
        expect(
            queueRowState(
                [
                    publication('a', 'p', 'scheduled', now + DAY),
                    publication('b', 'p', 'scheduled', now + DAY),
                ],
                new Set()
            )
        ).toBe('scheduled')
    })

    test('reads a by-hand publication due now before its scheduled state', () => {
        expect(
            queueRowState(
                [
                    publication('due', 'p', 'scheduled', now - 60_000, { deliveryMode: 'manual' }),
                    publication('later', 'p', 'scheduled', now + DAY),
                ],
                new Set(['due'])
            )
        ).toBe('due')
    })

    test('names a review as its own state, and history when nothing is open', () => {
        expect(
            queueRowState(
                [publication('r', 'p', 'draft', null, { draftReviewState: 'review_required' })],
                new Set()
            )
        ).toBe('review_required')
        expect(
            queueRowState(
                [
                    publication('a', 'p', 'published', now - DAY),
                    publication('b', 'p', 'cancelled', now - DAY),
                ],
                new Set()
            )
        ).toBe('published')
        expect(queueRowState([publication('c', 'p', 'cancelled', now - DAY)], new Set())).toBe(
            'cancelled'
        )
    })

    test('answers nothing for an empty row', () => {
        expect(queueRowState([], new Set())).toBeNull()
    })
})
