import { describe, expect, test } from 'bun:test'

import { partitionTimeSlotSegments } from '@/components/reui/event-calendar/event-calendar-time-grid'
import type { EventCalendarSegment } from '@/components/reui/event-calendar/event-calendar-types'

function segment(id: string): EventCalendarSegment {
    const start = new Date('2026-12-03T10:00:00Z')
    return {
        occurrence: {
            key: id,
            eventId: id,
            start,
            end: start,
            allDay: false,
            isRecurring: false,
            event: {
                id,
                title: `Post ${id}`,
                start,
                end: start,
                allDay: false,
            },
        },
        day: start,
        isStart: true,
        isEnd: true,
        continuesBefore: false,
        continuesAfter: false,
        startMin: 600,
        endMin: 600,
    }
}

describe('partitionTimeSlotSegments', () => {
    test('keeps one or two entries directly visible with no overflow', () => {
        expect(partitionTimeSlotSegments([])).toEqual({ visible: [], overflowCount: 0 })

        const one = [segment('a')]
        expect(partitionTimeSlotSegments(one)).toEqual({ visible: one, overflowCount: 0 })

        const two = [segment('a'), segment('b')]
        expect(partitionTimeSlotSegments(two)).toEqual({ visible: two, overflowCount: 0 })
    })

    test('shows the first entry and a +N overflow count for three or more entries in one hour', () => {
        const three = [segment('a'), segment('b'), segment('c')]
        expect(partitionTimeSlotSegments(three)).toEqual({
            visible: [three[0]!],
            overflowCount: 2,
        })

        const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(segment)
        expect(partitionTimeSlotSegments(six)).toEqual({
            visible: [six[0]!],
            overflowCount: 5,
        })
    })
})
