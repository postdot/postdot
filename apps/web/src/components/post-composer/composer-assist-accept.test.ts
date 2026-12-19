import { describe, expect, test } from 'bun:test'

import { composerAssistApplyProposal, composerAssistTargetText } from '@postdot/core'

import {
    initialPostComposition,
    postSharedScopeId,
    reducePostComposition,
} from './use-post-composition'

/**
 * Behaviour tests for accepting a writing-help proposal: the accept applies the proposed
 * text through the same reducer actions as typing, so a channel version becomes customized
 * exactly like a hand edit, a shared accept leaves channel versions alone, and accepting
 * one channel of an adapt proposal never touches the others.
 */

function composition(initial: Record<string, unknown> = {}) {
    return initialPostComposition({
        postTitle: 'Release notes',
        postContent: 'Shared text',
        publicationTargets: [
            {
                id: 'one',
                channelId: 'channel-one',
                content: '',
                customized: false,
                deliveryMode: 'manual',
                scheduledAt: '2026-12-01T10:00',
            },
            {
                id: 'two',
                channelId: 'channel-two',
                content: '',
                customized: false,
                deliveryMode: 'manual',
                scheduledAt: '2026-12-01T10:00',
            },
        ],
        ...initial,
    })
}

describe('composer assist accept', () => {
    test('accepting a shared proposal replaces the shared text and leaves channel versions shared', () => {
        const state = composition()
        const range = composerAssistTargetText(state.postContent, undefined)
        const next = reducePostComposition(state, {
            type: 'editText',
            scopeId: postSharedScopeId,
            content: composerAssistApplyProposal(state.postContent, range, 'Better shared text'),
        })
        expect(next.postContent).toBe('Better shared text')
        expect(next.publicationTargets.every(target => !target.customized)).toBe(true)
    })

    test('accepting a proposal on one channel customizes only that channel version', () => {
        const state = composition()
        const next = reducePostComposition(state, {
            type: 'editText',
            scopeId: 'one',
            content: 'Channel one version',
        })
        const one = next.publicationTargets.find(target => target.id === 'one')
        const two = next.publicationTargets.find(target => target.id === 'two')
        expect(one?.content).toBe('Channel one version')
        expect(one?.customized).toBe(true)
        expect(two?.customized).toBe(false)
        expect(next.postContent).toBe('Shared text')
    })

    test('accepting each version of an adapt proposal customizes every channel it names', () => {
        let state = composition()
        for (const [targetId, text] of [
            ['one', 'Version one'],
            ['two', 'Version two'],
        ] as const) {
            state = reducePostComposition(state, {
                type: 'editText',
                scopeId: targetId,
                content: text,
            })
        }
        expect(state.publicationTargets.map(target => target.content)).toEqual([
            'Version one',
            'Version two',
        ])
        expect(state.publicationTargets.every(target => target.customized)).toBe(true)
    })

    test('accepting a selection proposal splices only the selected range', () => {
        const state = composition({ postContent: 'hello brave world' })
        const range = composerAssistTargetText(state.postContent, { start: 6, end: 11 })
        expect(range.originalText).toBe('brave')
        const next = reducePostComposition(state, {
            type: 'editText',
            scopeId: postSharedScopeId,
            content: composerAssistApplyProposal(state.postContent, range, 'bold'),
        })
        expect(next.postContent).toBe('hello bold world')
    })

    test('a locked target refuses the accept edit like any other edit', () => {
        const state = composition()
        const locked = {
            ...state,
            publicationTargets: state.publicationTargets.map(target =>
                target.id === 'one' ? { ...target, locked: true } : target
            ),
        }
        const next = reducePostComposition(locked, {
            type: 'editText',
            scopeId: 'one',
            content: 'Should not land',
        })
        expect(next.publicationTargets.find(target => target.id === 'one')?.content).toBe('')
    })
})
