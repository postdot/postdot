import { expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'
import { agendaSections } from '@/lib/publication-queue'

import { queueRowTimeLabel } from './queue-agenda'

// Wednesday 2 December 2026, 10:00 UTC.
const now = Date.UTC(2026, 11, 2, 10)
// The plan the seeded data carries: work planned for March 2035.
const plannedFor = Date.UTC(2035, 2, 14, 8, 30)
// The day the post was written, months before it is due to go out.
const writtenOn = Date.UTC(2026, 11, 16, 12, 46)

function publication(
    state: PublicationSummary['state'],
    scheduledAt: number | null,
    extra: Partial<PublicationSummary> = {}
) {
    return {
        id: 'pub-a',
        postId: 'post-a',
        state,
        scheduledAt,
        publishedAt: state === 'published' ? scheduledAt : null,
        deliveryMode: 'automatic',
        draftReviewState: 'compatible',
        createdAt: writtenOn,
        updatedAt: writtenOn,
        lastEditedAt: writtenOn,
        ...extra,
    } as PublicationSummary
}

/**
 * QA1A-14: choosing an edit or creation order reorders the queue. It must not swap the date
 * a row shows, because a planned date and a written date mean different things.
 */
test('a row keeps its planned date whatever order the list is in', () => {
    const publications = [publication('scheduled', plannedFor)]

    for (const sort of ['queue', 'updated_desc', 'created_desc'] as const) {
        const sections = agendaSections(publications, 'posts', sort, new Set(), 'UTC', now)
        const item = sections.flatMap(section => section.items)[0]
        if (item === undefined) throw new Error(`the ${sort} order lost the only row`)
        expect(item.time).toBe(plannedFor)
        expect(
            queueRowTimeLabel({ locale: 'en', time: item.time, timeStyle: 'date', timeZone: 'UTC' })
        ).toContain('2035')
    }
})

test('a row says when the work happens, in the shape its section reads', () => {
    const plannedTime = Date.UTC(2026, 11, 2, 14, 0)

    // A day section reads as a clock; a week section adds the weekday; the rest show a date.
    expect(
        queueRowTimeLabel({ locale: 'en', time: plannedTime, timeStyle: 'clock', timeZone: 'UTC' })
    ).toBe('2:00 PM')
    expect(
        queueRowTimeLabel({
            locale: 'en',
            time: plannedTime,
            timeStyle: 'weekday',
            timeZone: 'UTC',
        })
    ).toContain('Wed')
    expect(
        queueRowTimeLabel({
            locale: 'fr',
            time: plannedTime,
            timeStyle: 'date',
            timeZone: 'UTC',
        })
    ).toContain('déc.')
    // A row with no moment yet (a draft) says nothing rather than a placeholder date.
    expect(
        queueRowTimeLabel({ locale: 'en', time: null, timeStyle: 'date', timeZone: 'UTC' })
    ).toBe('')
})
