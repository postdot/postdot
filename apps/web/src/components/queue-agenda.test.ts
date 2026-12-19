import { describe, expect, test } from 'bun:test'

import type { PublicationSummary } from '@/lib/api'
import { agendaSections } from '@/lib/publication-queue'

import { queueRowMotion, queueRowTimeLabel, queueRowTimeParts } from './queue-agenda'

/* cspell:disable — the zone and count words this file asserts are French and Arabic. */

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

/**
 * P10: a French queue row clipped the zone word inside "centrale". The date style now hands
 * the zone words back separately so the column can drop them to a second line; the short
 * styles keep one line because a clock time has no such tail.
 */
test('a dated row keeps its zone words apart from the time', () => {
    const planned = Date.UTC(2035, 2, 14, 8, 30)
    const parts = queueRowTimeParts({
        locale: 'fr',
        time: planned,
        timeStyle: 'date',
        timeZone: 'Europe/Paris',
    })
    expect(parts.label).toBe('14 mars 2035, 09:30')
    expect(parts.zone).toBe('heure d’Europe centrale')

    // The other styles still print one line, and a row with no date says nothing.
    expect(
        queueRowTimeParts({ locale: 'fr', time: planned, timeStyle: 'clock', timeZone: 'UTC' })
    ).toEqual({
        label: queueRowTimeLabel({
            locale: 'fr',
            time: planned,
            timeStyle: 'clock',
            timeZone: 'UTC',
        }),
        zone: '',
    })
    expect(
        queueRowTimeParts({ locale: 'fr', time: null, timeStyle: 'date', timeZone: 'UTC' })
    ).toEqual({ label: '', zone: '' })
})

describe('queueRowMotion', () => {
    const scaleKeys = (value: unknown): string[] => {
        if (value === null || typeof value !== 'object') return []
        return Object.entries(value).flatMap(([key, nested]) => [
            ...(key.startsWith('scale') ? [key] : []),
            ...scaleKeys(nested),
        ])
    }

    test('a row leaves toward its menu and returns from the right, on spring crisp', () => {
        const motion = queueRowMotion(false)
        expect(motion.initial).toEqual({ opacity: 0, x: 24 })
        expect(motion.animate).toEqual({ opacity: 1, x: 0 })
        expect(motion.exit.x).toBe(32)
        expect(motion.exit.transition.duration).toBe(0.18)
        expect(motion.transition).toMatchObject({
            layout: { type: 'spring', stiffness: 500, damping: 40, mass: 1 },
            x: { type: 'spring', stiffness: 500, damping: 40, mass: 1 },
        })
        expect(scaleKeys(motion)).toEqual([])
    })

    test('reduced motion collapses to an instant swap with no travel', () => {
        const motion = queueRowMotion(true)
        expect(motion.initial).toBe(false)
        expect(motion.exit.x).toBe(0)
        expect(motion.exit.transition.duration).toBe(0.01)
        expect(motion.transition).toEqual({ duration: 0.01 })
        expect(scaleKeys(motion)).toEqual([])
    })
})
