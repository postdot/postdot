import { expect, test } from 'bun:test'

import { scheduledConsequence } from './resource-lifecycle-section'

const labels = { none: 'none', cancelled: 'cancelled', pending: 'pending' }

test('no scheduled publications keeps the none sentence in both checkbox states', () => {
    expect(scheduledConsequence({ scheduled: 0, cancelPending: false, ...labels })).toBe('none')
    expect(scheduledConsequence({ scheduled: 0, cancelPending: true, ...labels })).toBe('none')
})

test('unchecked box never claims cancellation', () => {
    expect(scheduledConsequence({ scheduled: 3, cancelPending: false, ...labels })).toBe('pending')
})

test('checked box states the cancellation', () => {
    expect(scheduledConsequence({ scheduled: 3, cancelPending: true, ...labels })).toBe('cancelled')
})
