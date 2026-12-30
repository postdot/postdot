import { expect, test } from 'bun:test'

import {
    choicesOfLevel,
    defaultPermissions,
    levelOfChoices,
    permissionLevels,
} from './assistant-permissions'

test('losing something and spending ask at every level', () => {
    for (const level of permissionLevels)
        expect(choicesOfLevel(level)).toMatchObject({ delete: 'ask', spend: 'ask' })
})

test('a level is read back from its choices, and a mix has none', () => {
    for (const level of permissionLevels) expect(levelOfChoices(choicesOfLevel(level))).toBe(level)
    expect(levelOfChoices({ ...defaultPermissions, plan: 'alone' })).toBeNull()
    // Switching a cautious line by hand leaves the level, unless it promised to ask each time.
    expect(levelOfChoices({ ...choicesOfLevel('alone'), spend: 'alone' })).toBe('alone')
    expect(levelOfChoices({ ...choicesOfLevel('each'), spend: 'alone' })).toBeNull()
})
