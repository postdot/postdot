import { describe, expect, it } from 'bun:test'

import { sameScope, scopeBody, scopeName } from './conversation-scope'

const say = (key: string, values?: { readonly count: number }) =>
    values === undefined ? key : `${key} ${values.count}`

describe('who reads a shared conversation', () => {
    it('asks the server for exactly the scope that was chosen', () => {
        expect(scopeBody({ kind: 'project', projectId: 'p' })).toEqual({ projectId: 'p' })
        expect(scopeBody({ kind: 'channel', projectId: 'p', channelId: 'c' })).toEqual({
            projectId: 'p',
            channelId: 'c',
        })
        expect(scopeBody({ kind: 'cross_project', projectIds: ['p', 'q'] })).toEqual({
            projectIds: ['p', 'q'],
        })
    })

    it('takes the same projects in another order for the same readers', () => {
        const both = { kind: 'cross_project', projectIds: ['p', 'q'] } as const
        expect(sameScope(both, { ...both, projectIds: ['q', 'p'] })).toBe(true)
        expect(sameScope(both, { ...both, projectIds: ['q', 'r'] })).toBe(false)
        expect(
            sameScope(
                { kind: 'project', projectId: 'p' },
                { kind: 'channel', projectId: 'p', channelId: 'c' }
            )
        ).toBe(false)
    })

    it('names what it knows, and the kind of the rest', () => {
        const projects = [{ id: 'p', name: 'Field Notes' }]
        expect(scopeName({ kind: 'project', projectId: 'p' }, projects, [], say)).toBe(
            'Field Notes'
        )
        expect(
            scopeName({ kind: 'channel', projectId: 'p', channelId: 'c' }, projects, [], say)
        ).toBe('shared_scope_channel')
        expect(
            scopeName({ kind: 'cross_project', projectIds: ['p', 'q'] }, projects, [], say)
        ).toBe('shared_pill_project_count 2')
    })
})
