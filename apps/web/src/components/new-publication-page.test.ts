import { describe, expect, test } from 'bun:test'

import { serverDraftReadyFor } from './new-publication-page'

describe('composer server draft readiness', () => {
    test('a landed draft stays ready through a background refetch of the same key', () => {
        // The refetch re-reads the draft but never clears the ready key, so the composer
        // cannot re-enter its first-load shape and drop the input typed meanwhile.
        expect(serverDraftReadyFor('project-a:user-1', 'project-a', 'user-1')).toBe(true)
        expect(serverDraftReadyFor(null, 'project-a', 'user-1')).toBe(false)
    })

    test('readiness is per project and person, so a switch is a first load again', () => {
        expect(serverDraftReadyFor('project-a:user-1', 'project-b', 'user-1')).toBe(false)
        expect(serverDraftReadyFor('project-a:user-1', 'project-a', 'user-2')).toBe(false)
    })
})
