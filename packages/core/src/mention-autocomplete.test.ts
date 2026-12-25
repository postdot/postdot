import { describe, expect, test } from 'bun:test'

import {
    cycleMentionIndex,
    detectMentionQuery,
    formatMentionInsertion,
    mentionKeyAction,
    replaceMentionRange,
} from './mention-autocomplete'

describe('detectMentionQuery', () => {
    test('detects @ plus two characters at the caret', () => {
        expect(detectMentionQuery('hello @al')).toEqual({ start: 6, query: 'al' })
        expect(detectMentionQuery('@al')).toEqual({ start: 0, query: 'al' })
    })

    test('ignores a single character, mid-word @ and email addresses', () => {
        expect(detectMentionQuery('hello @a')).toBeNull()
        expect(detectMentionQuery('hello @al ice')).toBeNull()
        expect(detectMentionQuery('mail me at bob@example')).toBeNull()
        expect(detectMentionQuery('foo@al')).toBeNull()
    })

    test('carries a fediverse @host part in the query', () => {
        expect(detectMentionQuery('@bob@rem')).toEqual({ start: 0, query: 'bob@rem' })
        expect(detectMentionQuery('hi @bob@remote.example')).toEqual({
            start: 3,
            query: 'bob@remote.example',
        })
    })

    test('accepts handle characters after a space or a newline', () => {
        expect(detectMentionQuery('line one\n@al')).toEqual({ start: 9, query: 'al' })
        expect(detectMentionQuery('(#tag) @al')).toEqual({ start: 7, query: 'al' })
    })
})

describe('formatMentionInsertion', () => {
    test('wraps the handle with @ and one trailing space', () => {
        expect(formatMentionInsertion('alice')).toBe('@alice ')
        expect(formatMentionInsertion('bob@remote.example')).toBe('@bob@remote.example ')
        expect(formatMentionInsertion('alice.bsky.social')).toBe('@alice.bsky.social ')
    })

    test('strips a leading @ and rejects empty handles', () => {
        expect(formatMentionInsertion('@alice')).toBe('@alice ')
        expect(formatMentionInsertion('  ')).toBe('')
    })
})

describe('replaceMentionRange', () => {
    test('replaces the query range and places the caret after the insertion', () => {
        expect(replaceMentionRange('hello @al world', 6, 9, '@alice ')).toEqual({
            value: 'hello @alice  world',
            caret: 13,
        })
        expect(replaceMentionRange('@al', 0, 3, '@alice ')).toEqual({
            value: '@alice ',
            caret: 7,
        })
    })
})

describe('mentionKeyAction', () => {
    test('maps the navigation keys only while a list with suggestions is open', () => {
        expect(mentionKeyAction('ArrowDown', true, 3)).toBe('next')
        expect(mentionKeyAction('ArrowUp', true, 3)).toBe('previous')
        expect(mentionKeyAction('Enter', true, 3)).toBe('select')
        expect(mentionKeyAction('Escape', true, 3)).toBe('dismiss')
        expect(mentionKeyAction('ArrowDown', false, 3)).toBeNull()
        expect(mentionKeyAction('Enter', true, 0)).toBeNull()
        expect(mentionKeyAction('Escape', true, 0)).toBe('dismiss')
        expect(mentionKeyAction('a', true, 3)).toBeNull()
        expect(mentionKeyAction('Tab', true, 3)).toBeNull()
    })
})

describe('cycleMentionIndex', () => {
    test('wraps at both ends', () => {
        expect(cycleMentionIndex(0, 3, 'next')).toBe(1)
        expect(cycleMentionIndex(2, 3, 'next')).toBe(0)
        expect(cycleMentionIndex(0, 3, 'previous')).toBe(2)
        expect(cycleMentionIndex(0, 0, 'next')).toBe(0)
    })
})
