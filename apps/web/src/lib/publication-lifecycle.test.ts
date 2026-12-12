import { describe, expect, test } from 'bun:test'

import {
    canEditPublication,
    canRecordManualPublication,
    isManualPublicationDue,
    needsManualPublishConfirmation,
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

test('a scheduled manual publication can be recorded before its time', () => {
    expect(canRecordManualPublication({ deliveryMode: 'manual', state: 'scheduled' })).toBe(true)
    expect(canRecordManualPublication({ deliveryMode: 'automatic', state: 'scheduled' })).toBe(
        false
    )
    expect(canRecordManualPublication({ deliveryMode: 'manual', state: 'draft' })).toBe(false)
    expect(canRecordManualPublication({ deliveryMode: 'manual', state: 'published' })).toBe(false)
})
