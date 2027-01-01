import { describe, expect, it } from 'bun:test'

import { MobileApiError } from './api'
import {
    applyMentionTokens,
    assistantBlockKind,
    fillPlaceholders,
    historyCursor,
    mergeSharedMessages,
    publicationStateKey,
    readSharedApproval,
    stopPosition,
    turnIsBusy,
    unanswered,
    type SharedMessage,
    type SharedTurnStatus,
} from './assistant'
import { approvalActionKey } from './assistant-actions'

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

    it('does not read an unanswered request as an unconfigured assistant', () => {
        // The transport reports a dead connection as a bare 503 of its own.
        expect(assistantBlockKind(new MobileApiError(503, 'request_failed', ''))).toBeNull()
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
        expect(mergeSharedMessages(first, [message(1, 'hi')])).toBe(first)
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
    it('reads the last question again, whose answer comes under the same number', () => {
        // The server answers a poll with the turns after the cursor.
        const question = { ...message(7, 'question'), role: 'user' as const }
        const answer = { ...message(7, 'answer'), id: 'a7', role: 'assistant' as const }
        const server = [question, answer]
        const cursor = historyCursor([message(4, 'a'), question], 0)
        const polled = server.filter(({ position }) => position > cursor)
        expect(mergeSharedMessages([question], polled)).toEqual([question, answer])
        expect(historyCursor([], 12)).toBe(12)
    })
})

describe('unanswered', () => {
    const question = { ...message(3, 'hello'), role: 'user' as const }
    it('is a question whose turn ended without a word', () => {
        const running = { position: 3, authorId: 'u', authorName: 'A' }
        expect(unanswered([question], statusWith({}))).toBe(question)
        expect(unanswered([question], statusWith({ running }))).toBeNull()
        expect(unanswered([question, message(4, 'hi')], statusWith({}))).toBeNull()
        expect(unanswered([question], null)).toBeNull()
        expect(unanswered([], statusWith({}))).toBeNull()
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

describe('shared approvals', () => {
    const snapshot = JSON.stringify({
        display: {
            project: { id: 'p1', name: 'Field Notes', timeZone: 'Europe/Paris' },
            post: { id: 'post1', title: 'A morning at the tide gauge' },
            targets: [
                {
                    id: 'pub1',
                    title: 'A morning at the tide gauge',
                    channelName: 'Bluesky',
                    state: 'scheduled',
                    scheduledAt: 1_700_000_000_000,
                },
            ],
            crossProject: true,
            summaryLines: ['Renames the tag'],
        },
        arguments: { projectId: 'p1' },
    })

    it('reads the pinned target, schedule and summary from the snapshot', () => {
        const view = readSharedApproval(snapshot)
        expect(view).not.toBeNull()
        expect(view!.projectName).toBe('Field Notes')
        expect(view!.timeZone).toBe('Europe/Paris')
        expect(view!.otherProject).toBe(true)
        expect(view!.postTitle).toBe('A morning at the tide gauge')
        expect(view!.targets).toHaveLength(1)
        expect(view!.targets[0]!.channelName).toBe('Bluesky')
        expect(view!.summaryLines).toEqual(['Renames the tag'])
        expect(view!.exceedCadence).toBe(false)
        expect(view!.publishedCopies).toBe(false)
    })

    it('carries what a picture or a video would be made from, and what may be remembered', () => {
        const display = { project: { id: 'p1', name: 'Field Notes' }, targets: [] }
        const generation = { prompt: 'A glass koi pond', model: null, estimatedCost: 0.35 }
        const view = readSharedApproval(JSON.stringify({ display: { ...display, generation } }))
        expect(view!.generation).toEqual(generation)
        expect(view!.remember).toBeNull()
        const bare = readSharedApproval(
            JSON.stringify({ display: { ...display, remember: 'plan' } })
        )
        expect(bare!.generation).toBeNull()
        expect(bare!.remember).toBe('plan')
    })

    it('says which control of which site a browser action presses', () => {
        const view = readSharedApproval(
            JSON.stringify({
                display: {
                    project: { id: 'p1', name: 'Field Notes' },
                    targets: [],
                    browserSubmit: {
                        profile: '@lent-tab',
                        url: null,
                        origin: 'https://forum.example',
                        summary: 'Answer Mallory',
                        targetLabel: 'Post answer',
                    },
                },
            })
        )
        expect(view!.summaryLines).toEqual([
            'Answer Mallory',
            'Post answer',
            'https://forum.example',
        ])
    })

    it('flags a schedule over the channel limit and a post with published copies', () => {
        const overLimit = readSharedApproval(
            JSON.stringify({
                display: {
                    project: { id: 'p1', name: 'Field Notes' },
                    targets: [{ id: 'pub1', channelName: 'Bluesky', state: 'scheduled' }],
                    exceedCadence: true,
                },
            })
        )
        expect(overLimit!.exceedCadence).toBe(true)
        const published = readSharedApproval(
            JSON.stringify({
                display: {
                    project: { id: 'p1', name: 'Field Notes' },
                    targets: [
                        { id: 'pub1', channelName: 'Bluesky', state: 'published' },
                        { id: 'pub2', channelName: 'Mastodon', state: 'cancelled' },
                    ],
                },
            })
        )
        expect(published!.publishedCopies).toBe(true)
    })

    it('refuses a missing, truncated or empty snapshot', () => {
        expect(readSharedApproval(null)).toBeNull()
        expect(readSharedApproval('{"display":')).toBeNull()
        expect(readSharedApproval(JSON.stringify({ arguments: {} }))).toBeNull()
        expect(readSharedApproval(JSON.stringify({ display: { targets: [] } }))).toBeNull()
    })

    it('names the action of a known tool and leaves an unknown tool to decline', () => {
        expect(approvalActionKey('schedule_publications')).toBe(
            'assistant_action_schedule_publications'
        )
        expect(approvalActionKey('something_new')).toBeNull()
    })

    it('maps publication states and fills copied Studio placeholders', () => {
        expect(publicationStateKey('scheduled')).toBe('publication_state_queued')
        expect(publicationStateKey('unknown')).toBeNull()
        expect(fillPlaceholders('New time: {time}', { time: '18:00' })).toBe('New time: 18:00')
    })
})

describe('mention tokens', () => {
    it('turns the readable @Name into the server token at send time', () => {
        expect(
            applyMentionTokens('Ask @Avery Morgan about it', [{ id: 'u1', name: 'Avery Morgan' }])
        ).toBe('Ask @[Avery Morgan](person:u1) about it')
    })

    it('leaves a name nobody picked untouched and prefers the longest name', () => {
        expect(applyMentionTokens('hi @Nobody', [{ id: 'u1', name: 'Nobody Else' }])).toBe(
            'hi @Nobody'
        )
        expect(
            applyMentionTokens('@Avery Morgan and @Avery', [
                { id: 'u2', name: 'Avery' },
                { id: 'u1', name: 'Avery Morgan' },
            ])
        ).toBe('@[Avery Morgan](person:u1) and @[Avery](person:u2)')
    })
})
