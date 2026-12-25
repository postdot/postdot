import { describe, expect, it } from 'bun:test'

import {
    assessPostDeletion,
    canEditProjectRole,
    canSharePublicationForReview,
    isRemoteRemovalRunning,
    postDeletionRefusal,
    REMOTE_REMOVAL_STALE_AFTER_MS,
} from './post-actions'

describe('canEditProjectRole', () => {
    it('allows owners and editors, and refuses viewers or unknown roles', () => {
        expect(canEditProjectRole('owner')).toBe(true)
        expect(canEditProjectRole('editor')).toBe(true)
        expect(canEditProjectRole('viewer')).toBe(false)
        expect(canEditProjectRole(null)).toBe(false)
        expect(canEditProjectRole(undefined)).toBe(false)
    })
})

describe('assessPostDeletion and postDeletionRefusal', () => {
    it('groups channels by deletion impact and refuses sending before needs_answer before published', () => {
        const assessment = assessPostDeletion([
            { id: '1', state: 'draft' as const },
            { id: '2', state: 'scheduled' as const },
            { id: '3', state: 'ready' as const },
            { id: '4', state: 'published' as const },
            { id: '5', state: 'ambiguous' as const },
            { id: '6', state: 'publishing' as const },
            { id: '7', state: 'planned' as const },
        ])
        expect(assessment.sending.map(item => item.id)).toEqual(['6'])
        expect(assessment.needsAnswer.map(item => item.id)).toEqual(['5'])
        expect(assessment.scheduled.map(item => item.id)).toEqual(['2', '3', '7'])
        expect(assessment.published.map(item => item.id)).toEqual(['4'])
        expect(postDeletionRefusal(assessment, false)).toBe('sending')
        expect(postDeletionRefusal(assessment, true)).toBe('sending')
    })

    it('refuses ambiguous channels even for owners', () => {
        const assessment = assessPostDeletion([{ state: 'ambiguous' as const }])
        expect(postDeletionRefusal(assessment, true)).toBe('needs_answer')
    })

    it('gates published posts on canRemovePublished', () => {
        const assessment = assessPostDeletion([
            { state: 'scheduled' as const },
            { state: 'published' as const },
        ])
        expect(postDeletionRefusal(assessment, false)).toBe('published_forbidden')
        expect(postDeletionRefusal(assessment, true)).toBeNull()
    })

    it('allows deleting posts without blocking states', () => {
        const assessment = assessPostDeletion([
            { state: 'draft' as const },
            { state: 'scheduled' as const },
            { state: 'failed' as const },
            { state: 'cancelled' as const },
        ])
        expect(postDeletionRefusal(assessment, false)).toBeNull()
    })
})

describe('canSharePublicationForReview', () => {
    it('allows unpublished working states and excludes published, publishing, ambiguous and cancelled', () => {
        for (const state of ['draft', 'planned', 'scheduled', 'ready', 'failed'] as const) {
            expect(canSharePublicationForReview(state)).toBe(true)
        }
        for (const state of ['publishing', 'published', 'ambiguous', 'cancelled'] as const) {
            expect(canSharePublicationForReview(state)).toBe(false)
        }
    })
})

describe('isRemoteRemovalRunning', () => {
    it('reports true only while a running claim is within the lease window', () => {
        const now = 500_000
        expect(isRemoteRemovalRunning(null, now)).toBe(false)
        expect(isRemoteRemovalRunning({ state: 'failed', requestedAt: now - 1_000 }, now)).toBe(
            false
        )
        expect(isRemoteRemovalRunning({ state: 'running', requestedAt: null }, now)).toBe(false)
        expect(
            isRemoteRemovalRunning(
                { state: 'running', requestedAt: now - REMOTE_REMOVAL_STALE_AFTER_MS + 1 },
                now
            )
        ).toBe(true)
        expect(
            isRemoteRemovalRunning(
                { state: 'running', requestedAt: now - REMOTE_REMOVAL_STALE_AFTER_MS },
                now
            )
        ).toBe(false)
    })
})
