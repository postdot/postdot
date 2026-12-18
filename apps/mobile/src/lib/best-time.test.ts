import { describe, expect, it } from 'bun:test'

import { bestTimeSlotInstants, fillBestTimeNote } from './best-time'

const response = {
    timeZone: 'UTC',
    status: 'ok' as const,
    sampleSize: 42,
    slots: [
        { weekday: 2, hour: 9, score: 1.4, sampleSize: 5 },
        { weekday: 5, hour: 18, score: 1.2, sampleSize: 4 },
    ],
}

describe('bestTimeSlotInstants', () => {
    it('pins each slot to its next occurrence after now', () => {
        // Monday 2026-06-01 10:00 UTC: Tuesday 09:00 is next, then Friday 18:00.
        const now = Date.parse('2026-06-01T10:00:00Z')
        const instants = bestTimeSlotInstants(response, now)
        expect(instants).toEqual([
            { instant: Date.parse('2026-06-02T09:00:00Z'), weekday: 2, hour: 9 },
            { instant: Date.parse('2026-06-05T18:00:00Z'), weekday: 5, hour: 18 },
        ])
    })

    it('an insufficient hint has no slots to offer', () => {
        expect(
            bestTimeSlotInstants({ ...response, status: 'insufficient', slots: [] }, Date.now())
        ).toEqual([])
    })
})

describe('fillBestTimeNote', () => {
    it('fills the measured-post count', () => {
        expect(fillBestTimeNote('from {count} posts', 42)).toBe('from 42 posts')
    })
})
