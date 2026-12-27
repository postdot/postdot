import { describe, expect, test } from 'bun:test'

import {
    canEditPublication,
    canRecordManualPublication,
    connectionNeedsRepair,
    isConfirmationPending,
    isManualPublicationDue,
    manualPublicationTimestamps,
    needsManualPublishConfirmation,
    showsBothManualTimes,
} from './publication-lifecycle'

describe('publication lifecycle helpers', () => {
    test('keeps drafts, scheduled publications, and failed attempts editable', () => {
        expect(canEditPublication('draft')).toBe(true)
        expect(canEditPublication('scheduled')).toBe(true)
        expect(canEditPublication('failed')).toBe(true)
    })

    test('locks publications that have entered or completed delivery', () => {
        expect(canEditPublication('ready')).toBe(false)
        expect(canEditPublication('publishing')).toBe(false)
        expect(canEditPublication('published')).toBe(false)
        expect(canEditPublication('ambiguous')).toBe(false)
        expect(canEditPublication('cancelled')).toBe(false)
    })

    test('only marks due manual publications as ready for manual completion', () => {
        const due = {
            deliveryMode: 'manual' as const,
            scheduledAt: 1_000,
            state: 'scheduled' as const,
        }
        expect(isManualPublicationDue(due, 1_000)).toBe(true)
        expect(isManualPublicationDue(due, 999)).toBe(false)
        expect(isManualPublicationDue({ ...due, deliveryMode: 'automatic' }, 2_000)).toBe(false)
        expect(isManualPublicationDue({ ...due, state: 'draft' }, 2_000)).toBe(false)
        expect(isManualPublicationDue({ ...due, scheduledAt: null }, 2_000)).toBe(false)
    })
})

test('only a future-scheduled manual publication needs publish confirmation', () => {
    const future = {
        deliveryMode: 'manual' as const,
        scheduledAt: 2_000,
        state: 'scheduled' as const,
    }
    expect(needsManualPublishConfirmation(future, 1_000)).toBe(true)
    expect(needsManualPublishConfirmation(future, 2_000)).toBe(false)
    expect(needsManualPublishConfirmation({ ...future, scheduledAt: null }, 1_000)).toBe(false)
    expect(needsManualPublishConfirmation({ ...future, deliveryMode: 'automatic' }, 1_000)).toBe(
        false
    )
    expect(needsManualPublishConfirmation({ ...future, state: 'draft' }, 1_000)).toBe(false)
})

test('a past-due manual destination waits for confirmation, without claiming it is not live', () => {
    const pastDue = {
        deliveryMode: 'manual' as const,
        scheduledAt: 1_000,
        state: 'scheduled' as const,
    }
    expect(isConfirmationPending(pastDue, 1_001)).toBe(true)
    expect(isConfirmationPending(pastDue, 999)).toBe(false)
    expect(isConfirmationPending({ ...pastDue, deliveryMode: 'automatic' as const }, 2_000)).toBe(
        false
    )
    expect(isConfirmationPending({ ...pastDue, state: 'published' as const }, 2_000)).toBe(false)
    expect(isConfirmationPending({ ...pastDue, scheduledAt: null }, 2_000)).toBe(false)
})

test('a marked manual destination carries its scheduled and confirmation times apart', () => {
    const marked = {
        deliveryMode: 'manual' as const,
        publishedAt: 2_000,
        scheduledAt: 1_000,
        state: 'published' as const,
    }
    expect(manualPublicationTimestamps(marked)).toEqual({
        scheduledFor: 1_000,
        markedPublishedAt: 2_000,
    })
    expect(showsBothManualTimes(manualPublicationTimestamps(marked))).toBe(true)
    // Marked in the same moment it was scheduled for: one time says it all.
    expect(
        showsBothManualTimes(manualPublicationTimestamps({ ...marked, publishedAt: 1_000 }))
    ).toBe(false)
    // Still waiting: only the scheduled time exists.
    expect(
        manualPublicationTimestamps({ ...marked, publishedAt: null, state: 'scheduled' as const })
    ).toEqual({ scheduledFor: 1_000, markedPublishedAt: null })
    // An automatic destination went out through the platform, not a click.
    expect(
        manualPublicationTimestamps({ ...marked, deliveryMode: 'automatic' as const })
    ).toBeNull()
})

test('a scheduled manual publication can be recorded before its time', () => {
    expect(canRecordManualPublication({ deliveryMode: 'manual', state: 'scheduled' })).toBe(true)
    expect(canRecordManualPublication({ deliveryMode: 'automatic', state: 'scheduled' })).toBe(
        false
    )
    expect(canRecordManualPublication({ deliveryMode: 'manual', state: 'draft' })).toBe(false)
    expect(canRecordManualPublication({ deliveryMode: 'manual', state: 'published' })).toBe(false)
})

test('a failed automatic post waits for a connection that no longer works', () => {
    const failed = { channelId: 'coast', deliveryMode: 'automatic', state: 'failed' } as const
    const revoked = [{ channelId: 'coast', state: 'revoked' }] as const
    expect(connectionNeedsRepair(failed, revoked)).toBe(true)
    expect(connectionNeedsRepair(failed, [{ channelId: 'coast', state: 'active' }])).toBe(false)
    expect(connectionNeedsRepair(failed, [{ channelId: 'other', state: 'revoked' }])).toBe(false)
    expect(connectionNeedsRepair({ ...failed, state: 'published' }, revoked)).toBe(false)
    expect(connectionNeedsRepair({ ...failed, deliveryMode: 'manual' }, revoked)).toBe(false)
})
