import { describe, expect, test } from 'bun:test'

import {
    composerAssistApplyProposal,
    composerAssistTargetText,
    composerAssistWarnings,
} from './composer-assist'

describe('composer assist warnings', () => {
    test('a proposal within every channel limit and with the same links and mentions carries no warning', () => {
        const original = 'Release today https://example.com/a ping @ada'
        const proposed = 'Release today https://example.com/a ping @ada now'
        expect(
            composerAssistWarnings(original, proposed, [
                { channelName: 'Newsletter', maxLength: 500 },
            ])
        ).toEqual([])
    })

    test('a proposal over a channel limit warns with the channel name', () => {
        const warnings = composerAssistWarnings('short', 'a much longer proposed text', [
            { channelName: 'X', maxLength: 10 },
            { channelName: 'Blog', maxLength: 1000 },
        ])
        expect(warnings).toEqual([{ code: 'over-limit', channelName: 'X' }])
    })

    test('a proposal that drops a link warns', () => {
        const warnings = composerAssistWarnings(
            'see https://example.com/a for details',
            'see the page for details'
        )
        expect(warnings.map(warning => warning.code)).toContain('links-changed')
    })

    test('a replaced link warns with the old and the new link', () => {
        const warnings = composerAssistWarnings(
            'see https://example.com/a for details',
            'see https://example.org/b for details'
        )
        expect(warnings).toEqual([
            { code: 'links-changed', from: 'https://example.com/a', to: 'https://example.org/b' },
        ])
    })

    test('a dropped link warns with the removed link only', () => {
        const warnings = composerAssistWarnings(
            'see https://example.com/a for details',
            'see the page for details'
        )
        expect(warnings).toEqual([{ code: 'links-changed', from: 'https://example.com/a' }])
    })

    test('a proposal that adds a mention warns', () => {
        const warnings = composerAssistWarnings('hello team', 'hello @ada team')
        expect(warnings.map(warning => warning.code)).toContain('mentions-changed')
    })

    test('the same links in a different order do not warn', () => {
        const warnings = composerAssistWarnings(
            'https://a.example https://b.example',
            'https://b.example then https://a.example'
        )
        expect(warnings.map(warning => warning.code)).not.toContain('links-changed')
    })
})

describe('composer assist target text', () => {
    test('a valid selection targets the selected range', () => {
        expect(composerAssistTargetText('hello world', { start: 6, end: 11 })).toEqual({
            originalText: 'world',
            start: 6,
            end: 11,
        })
    })

    test('an absent or invalid selection targets the whole text', () => {
        expect(composerAssistTargetText('hello', undefined)).toEqual({
            originalText: 'hello',
            start: 0,
            end: 5,
        })
        expect(composerAssistTargetText('hello', { start: 2, end: 99 })).toEqual({
            originalText: 'hello',
            start: 0,
            end: 5,
        })
        expect(composerAssistTargetText('hello', { start: 3, end: 3 })).toEqual({
            originalText: 'hello',
            start: 0,
            end: 5,
        })
    })
})

describe('composer assist apply', () => {
    test('splices the proposal into the targeted range and leaves the rest untouched', () => {
        expect(
            composerAssistApplyProposal('hello world again', { start: 6, end: 11 }, 'there')
        ).toBe('hello there again')
    })

    test('replacing the whole text returns the proposal', () => {
        expect(composerAssistApplyProposal('old', { start: 0, end: 3 }, 'new')).toBe('new')
    })
})
