import { afterEach, describe, expect, test } from 'bun:test'

import {
    applyComposerBridgeText,
    buildComposerAssistantHandoffPrompt,
    composerBridgeCandidateText,
    composerBridgeNeedsConfirmation,
    getComposerBridgeRegistration,
    registerComposerBridgeComposer,
    subscribeComposerBridge,
    type ComposerBridgeComposer,
} from '@/lib/composer-assistant-bridge'

/**
 * The bridge contract both surfaces rely on: an apply lands only in a mounted, unlocked
 * composer of the same project; a handoff prompt carries whichever sections have text
 * and never empty headings. Registration cleanup only clears its own registration.
 */

const cleanups: Array<() => void> = []
afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
})

function composer(overrides: Partial<ComposerBridgeComposer> = {}): ComposerBridgeComposer {
    return {
        projectId: 'project-1',
        unlocked: true,
        getBody: () => '',
        applyBody: () => undefined,
        ...overrides,
    }
}

function register(input: ComposerBridgeComposer): ComposerBridgeComposer {
    cleanups.push(registerComposerBridgeComposer(input))
    return input
}

describe('composer bridge registration', () => {
    test('apply reaches the registered composer body', () => {
        const applied: string[] = []
        register(
            composer({
                applyBody: text => {
                    applied.push(text)
                },
            })
        )
        expect(applyComposerBridgeText({ text: 'New body', projectId: 'project-1' })).toBe(true)
        expect(applied).toEqual(['New body'])
    })

    test('apply refuses when no composer is mounted', () => {
        expect(getComposerBridgeRegistration()).toBe(null)
        expect(applyComposerBridgeText({ text: 'New body' })).toBe(false)
    })

    test('apply refuses a locked composer', () => {
        register(composer({ unlocked: false }))
        expect(applyComposerBridgeText({ text: 'New body' })).toBe(false)
    })

    test('apply refuses text written for another project', () => {
        register(composer())
        expect(applyComposerBridgeText({ text: 'New body', projectId: 'project-2' })).toBe(false)
    })

    test('apply without a project scope reaches any mounted composer', () => {
        const applied: string[] = []
        register(
            composer({
                applyBody: text => {
                    applied.push(text)
                },
            })
        )
        expect(applyComposerBridgeText({ text: 'Draft' })).toBe(true)
        expect(applied).toEqual(['Draft'])
    })

    test('whitespace-only text never applies', () => {
        register(composer())
        expect(applyComposerBridgeText({ text: '  \n ' })).toBe(false)
    })

    test('a replaced registration survives the earlier unregister', () => {
        const first = registerComposerBridgeComposer(composer({ projectId: 'project-1' }))
        const second = registerComposerBridgeComposer(composer({ projectId: 'project-2' }))
        cleanups.push(second)
        first()
        expect(getComposerBridgeRegistration()?.projectId).toBe('project-2')
    })

    test('unregister clears the registration and notifies subscribers', () => {
        let notifications = 0
        const unsubscribe = subscribeComposerBridge(() => notifications++)
        cleanups.push(unsubscribe)
        const cleanup = registerComposerBridgeComposer(composer())
        cleanups.push(cleanup)
        expect(notifications).toBe(1)
        cleanup()
        expect(notifications).toBe(2)
        expect(getComposerBridgeRegistration()).toBe(null)
    })
})

describe('composer bridge candidate text', () => {
    test('a fenced draft is the candidate, without the fence', () => {
        expect(
            composerBridgeCandidateText(
                'Here is a draft:\n\n```\nHello world\nSecond line\n```\n\nSay the word.'
            )
        ).toBe('Hello world\nSecond line')
    })

    test('a plain message is its own candidate, trimmed', () => {
        expect(composerBridgeCandidateText('  Hello world  ')).toBe('Hello world')
    })

    test('an empty message has no candidate', () => {
        expect(composerBridgeCandidateText('  \n ')).toBe('')
        expect(composerBridgeCandidateText('```\n\n```')).toBe('')
    })
})

describe('composer bridge confirmation', () => {
    test('an empty composer body needs no confirmation', () => {
        expect(composerBridgeNeedsConfirmation('')).toBe(false)
        expect(composerBridgeNeedsConfirmation('  \n')).toBe(false)
    })

    test('existing body text needs confirmation before replacement', () => {
        expect(composerBridgeNeedsConfirmation('Current words')).toBe(true)
    })
})

describe('composer handoff prompt', () => {
    test('carries intro, title, draft and proposal in order', () => {
        expect(
            buildComposerAssistantHandoffPrompt({
                intro: 'I’m working on a post for News. Help me refine this draft.',
                titleLabel: 'Title',
                title: 'Launch day',
                draftLabel: 'Draft',
                body: 'We shipped it.',
                proposalLabel: 'Suggestion from writing help',
                proposalText: 'We shipped today.',
            })
        ).toBe(
            [
                'I’m working on a post for News. Help me refine this draft.',
                'Title:\nLaunch day',
                'Draft:\nWe shipped it.',
                'Suggestion from writing help:\nWe shipped today.',
            ].join('\n\n')
        )
    })

    test('sections without text are omitted entirely', () => {
        expect(
            buildComposerAssistantHandoffPrompt({
                intro: 'Help me refine this draft.',
                titleLabel: 'Title',
                title: '  ',
                draftLabel: 'Draft',
                body: 'Only the draft.',
            })
        ).toBe('Help me refine this draft.\n\nDraft:\nOnly the draft.')
    })

    test('an empty composer hands over the intro alone', () => {
        expect(buildComposerAssistantHandoffPrompt({ intro: 'Help me refine this draft.' })).toBe(
            'Help me refine this draft.'
        )
    })
})
