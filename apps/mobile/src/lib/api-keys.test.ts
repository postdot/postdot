import { describe, expect, it } from 'bun:test'

import { isScopeComplete, needsEveryProject, scopeChanges, type ApiKey } from './api-keys'

const key: ApiKey = {
    id: 'k',
    name: 'Script',
    projectAccess: ['a', 'b'],
    actionAccess: 'all',
    expiresAt: null,
    lastUsedAt: null,
    lastClient: null,
    origin: 'manual',
}

describe('changing what a key may do', () => {
    it('sends only what differs, whatever the order it was ticked in', () => {
        expect(scopeChanges(key, { projects: ['b', 'a'], actions: 'all' })).toEqual({})
        expect(scopeChanges(key, { projects: 'all', actions: ['project:read'] })).toEqual({
            projectIds: null,
            actionAccess: ['project:read'],
        })
    })

    it('waits for at least one project and one action', () => {
        expect(isScopeComplete({ projects: [], actions: 'all' })).toBe(false)
        expect(isScopeComplete({ projects: 'all', actions: [] })).toBe(false)
        expect(isScopeComplete({ projects: 'all', actions: 'all' })).toBe(true)
    })

    it('says when an action is lost on a key held to a few projects', () => {
        expect(needsEveryProject({ projects: ['a'], actions: ['conversation:read'] })).toBe(true)
        expect(needsEveryProject({ projects: 'all', actions: ['conversation:read'] })).toBe(false)
        expect(needsEveryProject({ projects: ['a'], actions: ['project:read'] })).toBe(false)
    })
})
