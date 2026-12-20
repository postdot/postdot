import { describe, expect, test } from 'bun:test'

import { composerAssistApplyProposal, composerAssistTargetText } from '@postdot/core'

import {
    composerAssistAdaptAvailable,
    composerAssistRevisionMoved,
    composerAssistTargetAcceptRefused,
} from '@/lib/composer-assist-guards'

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

describe('composer assist adapt guards', () => {
    test('adapt is available only for a whole body with at least one channel', () => {
        expect(
            composerAssistAdaptAvailable({ field: 'body', selection: undefined, channelCount: 2 })
        ).toBe(true)
        expect(
            composerAssistAdaptAvailable({ field: 'title', selection: undefined, channelCount: 2 })
        ).toBe(false)
        expect(
            composerAssistAdaptAvailable({
                field: 'body',
                selection: { start: 0, end: 5 },
                channelCount: 2,
            })
        ).toBe(false)
        expect(
            composerAssistAdaptAvailable({ field: 'body', selection: undefined, channelCount: 0 })
        ).toBe(false)
        // A collapsed range selects nothing, so the whole body still adapts.
        expect(
            composerAssistAdaptAvailable({
                field: 'body',
                selection: { start: 3, end: 3 },
                channelCount: 1,
            })
        ).toBe(true)
    })

    test('an untouched target at the origin text accepts', () => {
        expect(
            composerAssistTargetAcceptRefused({
                snapshotText: 'Shared text',
                currentText: 'Shared text',
                writable: true,
                originText: 'Shared text',
            })
        ).toBe(false)
    })

    test('a target edited or customized since the snapshot refuses', () => {
        expect(
            composerAssistTargetAcceptRefused({
                snapshotText: 'Shared text',
                currentText: 'Own words typed meanwhile',
                writable: true,
                originText: 'Shared text',
            })
        ).toBe(true)
    })

    test('a target that already held its own words at request time refuses', () => {
        expect(
            composerAssistTargetAcceptRefused({
                snapshotText: 'Channel own text',
                currentText: 'Channel own text',
                writable: true,
                originText: 'Shared text',
            })
        ).toBe(true)
    })

    test('an unchanged server revision key accepts; a moved one refuses', () => {
        expect(composerAssistRevisionMoved('4:pub-1.2.1', '4:pub-1.2.1')).toBe(false)
        // The post source revision moved under the pending proposal.
        expect(composerAssistRevisionMoved('4:pub-1.2.1', '5:pub-1.2.1')).toBe(true)
        // A server refresh bumped this channel draft revision.
        expect(composerAssistRevisionMoved('4:pub-1.2.1', '4:pub-1.3.1')).toBe(true)
        // Another channel refreshed while this proposal was in flight.
        expect(composerAssistRevisionMoved('4:pub-1.2.1,pub-2.1.0', '4:pub-1.2.1,pub-2.2.0')).toBe(
            true
        )
        // A key that appears or vanishes after the snapshot also refuses: the snapshot
        // existed, so the current state no longer describes the proposal's post.
        expect(composerAssistRevisionMoved('4:pub-1.2.1', undefined)).toBe(true)
    })

    test('without a revision snapshot the text guard alone decides', () => {
        expect(composerAssistRevisionMoved(undefined, undefined)).toBe(false)
        expect(composerAssistRevisionMoved(undefined, '4:pub-1.2.1')).toBe(false)
    })

    test('refuses a locked or removed target, or one missing from the snapshot', () => {
        const base = {
            snapshotText: 'Shared text',
            currentText: 'Shared text',
            originText: 'Shared text',
        }
        expect(composerAssistTargetAcceptRefused({ ...base, writable: false })).toBe(true)
        expect(
            composerAssistTargetAcceptRefused({ ...base, writable: true, currentText: undefined })
        ).toBe(true)
        expect(
            composerAssistTargetAcceptRefused({ ...base, writable: true, snapshotText: undefined })
        ).toBe(true)
    })
})
