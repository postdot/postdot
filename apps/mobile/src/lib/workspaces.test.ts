import { describe, expect, it } from 'bun:test'

import { highestRole, isSameTeamName, servesClient } from './workspaces'

// cspell:ignore Éditeurs

it('reads the highest of the roles that come together', () => {
    expect(highestRole('member, admin')).toBe('admin')
    expect(highestRole('admin,owner')).toBe('owner')
    expect(highestRole('something else')).toBe('member')
})

describe('renaming a group the workspace began with', () => {
    const editors = { id: 'postdot-workspace-team:w:editors', name: 'Editors', isDefault: true }

    it('keeps its name in every language when the word that was read is saved again', () => {
        expect(isSameTeamName('w', editors, 'Editors')).toBe(true)
        expect(isSameTeamName('w', editors, 'Éditeurs')).toBe(true)
        expect(isSameTeamName('w', editors, 'Newsroom')).toBe(false)
    })

    it('takes any new name for a group somebody made', () => {
        const own = { id: 'other', name: 'Editors', isDefault: false }
        expect(isSameTeamName('w', own, 'Éditeurs')).toBe(false)
    })
})

it('finds the channels of a client through the projects that still use them', () => {
    const clients = { a: 'acme', b: null }
    const usage = (projectId: string, state: 'active' | 'detached') => ({
        projectId,
        name: projectId,
        state,
    })
    const shared = { usages: [usage('a', 'active'), usage('b', 'active')] }
    const left = { usages: [usage('a', 'detached'), usage('b', 'active')] }
    expect(servesClient(shared, clients, 'acme')).toBe(true)
    expect(servesClient(shared, clients, null)).toBe(false)
    expect(servesClient(left, clients, 'acme')).toBe(false)
    expect(servesClient(left, clients, null)).toBe(true)
})
