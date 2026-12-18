import { describe, expect, it } from 'bun:test'

import { MobileApiError } from './api'
import {
    assistantBlockKind,
    historyCursor,
    mergeSharedMessages,
    stopPosition,
    turnIsBusy,
    type SharedMessage,
    type SharedTurnStatus,
} from './assistant'

function message(position: number, content: string): SharedMessage {
    return {
        position,
        id: `m${position}`,
        role: position % 2 === 0 ? 'assistant' : 'user',
        content,
        createdAt: position,
        author: null,
        replyToMessageId: null,
        incomplete: false,
        needsReview: false,
    }
}

function statusWith(overrides: Partial<SharedTurnStatus>): SharedTurnStatus {
    return { running: null, queued: [], approvals: [], cursor: 0, ...overrides }
}

describe('assistantBlockKind', () => {
    it('names the Labs switch and the unconfigured assistant', () => {
        expect(assistantBlockKind(new MobileApiError(403, 'labs_feature_disabled', ''))).toBe(
            'shared_off'
        )
        expect(assistantBlockKind(new MobileApiError(503, 'unavailable', ''))).toBe(
            'not_configured'
        )
    })

    it('leaves other failures unnamed', () => {
        expect(assistantBlockKind(new MobileApiError(500, 'request_failed', ''))).toBeNull()
        expect(assistantBlockKind(new Error('boom'))).toBeNull()
        expect(assistantBlockKind(null)).toBeNull()
    })
})

describe('mergeSharedMessages', () => {
    it('appends a polled page and replaces a re-read position', () => {
        const first = [message(1, 'hi'), message(2, 'hello')]
        const merged = mergeSharedMessages(first, [message(2, 'hello again'), message(3, 'next')])
        expect(merged.map(entry => entry.content)).toEqual(['hi', 'hello again', 'next'])
    })

    it('keeps the same list when a poll brings nothing', () => {
        const first = [message(1, 'hi')]
        expect(mergeSharedMessages(first, [])).toBe(first)
    })

    it('keeps a turn whose question and answer share one position', () => {
        const question = message(1, 'question')
        const answer = { ...message(1, 'answer'), id: 'm1-answer', role: 'assistant' as const }
        const merged = mergeSharedMessages(
            [question, answer],
            [{ ...question, content: 'question, edited' }]
        )
        expect(merged.map(entry => entry.content)).toEqual(['question, edited', 'answer'])
    })
})

describe('historyCursor', () => {
    it('asks after the last committed position', () => {
        expect(historyCursor([message(4, 'a'), message(7, 'b')], 0)).toBe(7)
        expect(historyCursor([], 12)).toBe(12)
    })
})

describe('turn liveness', () => {
    it('is busy while a turn runs or waits', () => {
        expect(
            turnIsBusy(statusWith({ running: { position: 3, authorId: 'u', authorName: 'A' } }))
        ).toBe(true)
        expect(
            turnIsBusy(statusWith({ queued: [{ position: 4, authorId: 'u', authorName: 'A' }] }))
        ).toBe(true)
        expect(turnIsBusy(statusWith({}))).toBe(false)
        expect(turnIsBusy(null)).toBe(false)
    })

    it('stops the running turn first, then the queue head', () => {
        const queued = { position: 9, authorId: 'u', authorName: 'A' }
        expect(
            stopPosition(
                statusWith({
                    running: { position: 5, authorId: 'u', authorName: 'A' },
                    queued: [queued],
                })
            )
        ).toBe(5)
        expect(stopPosition(statusWith({ queued: [queued] }))).toBe(9)
        expect(stopPosition(statusWith({}))).toBeNull()
    })
})
