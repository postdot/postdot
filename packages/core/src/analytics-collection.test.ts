import { describe, expect, test } from 'bun:test'

import {
    analyticsCollectionDueAt,
    defaultAnalyticsCollectionStepsHours,
    isAnalyticsCollectionDue,
    nextAnalyticsCollectionAt,
    normalizeAnalyticsCollectionStepsHours,
    remainingAnalyticsCollectionSteps,
} from './analytics-collection'

const hour = 60 * 60 * 1000
const day = 24 * hour
const publishedAt = Date.UTC(2026, 0, 5, 9)

describe('analytics collection ladder', () => {
    test('waits for the first step', () => {
        expect(
            isAnalyticsCollectionDue({
                publishedAt,
                lastCollectedAt: null,
                now: publishedAt + hour / 2,
            })
        ).toBe(false)
        expect(
            analyticsCollectionDueAt({
                publishedAt,
                lastCollectedAt: null,
                now: publishedAt + hour,
            })
        ).toBe(publishedAt + hour)
    })

    test('moves to the next step after a read, without repeating the one it covered', () => {
        const firstRead = publishedAt + hour
        const secondStep = publishedAt + 6 * hour
        expect(
            isAnalyticsCollectionDue({
                publishedAt,
                lastCollectedAt: firstRead,
                now: firstRead + hour,
            })
        ).toBe(false)
        expect(
            analyticsCollectionDueAt({ publishedAt, lastCollectedAt: firstRead, now: secondStep })
        ).toBe(secondStep)
    })

    test('takes a step it missed late instead of skipping it', () => {
        // The server was down for the 1-hour and 6-hour steps and wakes at 8 hours.
        const now = publishedAt + 8 * hour
        expect(analyticsCollectionDueAt({ publishedAt, lastCollectedAt: null, now })).toBe(
            publishedAt + hour
        )
    })

    test('treats a read a few minutes before its step as covering it', () => {
        const early = publishedAt + hour - 5 * 60 * 1000
        expect(
            isAnalyticsCollectionDue({
                publishedAt,
                lastCollectedAt: early,
                now: publishedAt + hour,
            })
        ).toBe(false)
    })

    test('stops after the last step', () => {
        const lastStep = publishedAt + 720 * hour
        expect(
            isAnalyticsCollectionDue({
                publishedAt,
                lastCollectedAt: lastStep,
                now: lastStep + 40 * day,
            })
        ).toBe(false)
        expect(
            nextAnalyticsCollectionAt({ publishedAt, lastCollectedAt: lastStep, now: lastStep })
        ).toBeNull()
    })

    test('reports the upcoming step and the remaining count for a dry run', () => {
        const lastCollectedAt = publishedAt + 24 * hour
        expect(
            nextAnalyticsCollectionAt({
                publishedAt,
                lastCollectedAt,
                now: publishedAt + 25 * hour,
            })
        ).toBe(publishedAt + 72 * hour)
        expect(remainingAnalyticsCollectionSteps({ publishedAt, lastCollectedAt })).toBe(3)
        expect(remainingAnalyticsCollectionSteps({ publishedAt, lastCollectedAt: null })).toBe(
            defaultAnalyticsCollectionStepsHours.length
        )
    })

    test('normalizes a saved ladder to whole ascending hours', () => {
        expect(normalizeAnalyticsCollectionStepsHours([24, 1, 24, 0, -5, 6.7])).toEqual([1, 6, 24])
        expect(normalizeAnalyticsCollectionStepsHours([])).toEqual([
            ...defaultAnalyticsCollectionStepsHours,
        ])
    })

    test('a custom ladder is honoured', () => {
        expect(
            isAnalyticsCollectionDue({
                publishedAt,
                lastCollectedAt: null,
                now: publishedAt + 2 * hour,
                stepsHours: [3],
            })
        ).toBe(false)
        expect(
            analyticsCollectionDueAt({
                publishedAt,
                lastCollectedAt: null,
                now: publishedAt + 3 * hour,
                stepsHours: [3],
            })
        ).toBe(publishedAt + 3 * hour)
    })
})
