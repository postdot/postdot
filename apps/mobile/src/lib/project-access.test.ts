import { expect, it } from 'bun:test'

import { seededGroupWord } from './project-access'

it('translates a group only while it keeps the name every workspace begins with', () => {
    const editors = { id: 'postdot-workspace-team:w1:editors', name: 'Editors', isDefault: true }
    expect(seededGroupWord('w1', editors)).toBe('access_workspace_group_editors')
    expect(seededGroupWord('w1', { ...editors, name: 'Writers' })).toBeNull()
    expect(seededGroupWord('w1', { ...editors, name: 'Viewers' })).toBeNull()
    expect(seededGroupWord('w1', { id: 'other', name: 'Editors', isDefault: false })).toBeNull()
})
