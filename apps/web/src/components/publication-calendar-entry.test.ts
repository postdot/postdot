import { expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'

import { calendarEntryPlanned } from './publication-calendar-entry'

// Wednesday 2 December 2026, 10:00 UTC: the moment the summaries carry.
const writtenOn = Date.UTC(2026, 11, 2, 10)

function publication(
    id: string,
    state: PublicationSummary['state'],
    extra: Partial<PublicationSummary> = {}
) {
    return {
        id,
        postId: 'post-a',
        state,
        scheduledAt: writtenOn,
        publishedAt: state === 'published' ? writtenOn : null,
        deliveryMode: 'automatic',
        draftReviewState: 'compatible',
        createdAt: writtenOn,
        updatedAt: writtenOn,
        lastEditedAt: writtenOn,
        ...extra,
    } as PublicationSummary
}

/* RC-080: the Planned state must be visible on a calendar entry, quietly. The mark is the
   dashed outline keyed off calendarEntryPlanned; these tests pin the rule that decides it. */

test('an entry with a planned channel is marked, even beside confirmed ones', () => {
    // QA N3: confirming one of four leaves the post Planned, so any planned channel marks
    // the whole entry rather than only a fully unconfirmed one.
    expect(
        calendarEntryPlanned([
            publication('pub-a', 'scheduled'),
            publication('pub-b', 'planned'),
            publication('pub-c', 'scheduled'),
        ])
    ).toBe(true)
    expect(calendarEntryPlanned([publication('pub-a', 'planned')])).toBe(true)
})

test('an entry whose channels are all decided is not marked', () => {
    expect(
        calendarEntryPlanned([publication('pub-a', 'scheduled'), publication('pub-b', 'scheduled')])
    ).toBe(false)
    expect(calendarEntryPlanned([publication('pub-a', 'published')])).toBe(false)
    expect(calendarEntryPlanned([publication('pub-a', 'failed')])).toBe(false)
    expect(calendarEntryPlanned([publication('pub-a', 'draft')])).toBe(false)
})

test('an empty entry is not marked', () => {
    expect(calendarEntryPlanned([])).toBe(false)
})
