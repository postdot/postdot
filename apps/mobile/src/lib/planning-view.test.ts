import { expect, test } from 'bun:test'

import { planningView } from './planning-view'

test('Planning reopens the last choice unless a link asks for a particular view', () => {
    expect(planningView(undefined, 'month')).toBe('month')
    expect(planningView(undefined, 'list')).toBe('list')
    expect(planningView('calendar', 'list')).toBe('week')
    expect(planningView('list', 'month')).toBe('list')
    expect(planningView(undefined, null)).toBe('week')
    expect(planningView(undefined, 'unknown')).toBe('week')
})
