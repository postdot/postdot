import { expect, test } from 'bun:test'

import { groupDeleteAccessLine } from './workspace-groups-section'

test('group delete line names one granted project', () => {
    expect(groupDeleteAccessLine(['Field Notes'], 'en')).toBe('Its access to Field Notes will end.')
})

test('group delete line names up to three granted projects', () => {
    expect(groupDeleteAccessLine(['Field Notes', 'Postdot', 'Manual'], 'en')).toBe(
        'Its access to Field Notes, Postdot, Manual will end.'
    )
})

test('group delete line falls back to the count for long lists', () => {
    expect(groupDeleteAccessLine(['A', 'B', 'C', 'D'], 'en')).toBe(
        'Its access to 4 projects will end.'
    )
    expect(groupDeleteAccessLine(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'], 'en')).toBe(
        'Its access to 10 projects will end.'
    )
})
