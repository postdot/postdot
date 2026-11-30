import { describe, expect, test } from 'bun:test'

import {
    assistantReferenceToken,
    parseAssistantReferences,
    splitAssistantMessageParts,
} from './assistant-reference'

const photo = {
    kind: 'media',
    projectId: 'p1',
    id: 'asset-1',
    title: 'launch [final].jpg',
} as const

describe('assistant references', () => {
    test('round-trips a media reference with a sanitized title', () => {
        const token = assistantReferenceToken(photo)
        expect(token).toBe('@[launch final .jpg](media:p1:asset-1)')
        expect(parseAssistantReferences(`See ${token}`)).toEqual([
            { kind: 'media', projectId: 'p1', id: 'asset-1', title: 'launch final .jpg' },
        ])
    })

    test('round-trips titles with brackets, line breaks and edge whitespace', () => {
        const titles: [string, string][] = [
            ['a]b', 'a b'],
            ['line one\nline two\r\n', 'line one line two'],
            ['  padded  ', 'padded'],
            ['[[x]]', 'x'],
            ['@[nested](post:p1:x)', '@ nested (post:p1:x)'],
            [' \n ', 'media'],
        ]
        for (const [title, expected] of titles) {
            const token = assistantReferenceToken({ ...photo, title })
            const parsed = parseAssistantReferences(`before ${token} after`)
            expect(parsed).toEqual([{ ...photo, title: expected }])
            expect(assistantReferenceToken(parsed[0]!)).toBe(token)
        }
    })

    test('keeps `@[` typed right before a chip as text', () => {
        const chip = assistantReferenceToken({ ...photo, title: 'banner.png' })
        expect(splitAssistantMessageParts(`see @[${chip} now`)).toEqual([
            { type: 'text', text: 'see @[' },
            { type: 'reference', reference: { ...photo, title: 'banner.png' } },
            { type: 'text', text: ' now' },
        ])
        // Older tokens whose title kept a `[` still parse.
        expect(parseAssistantReferences('@[launch [final .jpg](media:p1:asset-1)')).toEqual([
            { ...photo, title: 'launch [final .jpg' },
        ])
    })

    test('splits interleaved text, mentions and inline media in exact order', () => {
        const post = {
            kind: 'post',
            projectId: 'p1',
            id: 'post-9',
            title: 'Spring launch',
        } as const
        const second = {
            kind: 'media',
            projectId: 'p1',
            id: 'asset-2',
            title: 'banner.png',
        } as const
        const message = `Compare ${assistantReferenceToken(photo)} with ${assistantReferenceToken(second)} for ${assistantReferenceToken(post)}.`
        expect(splitAssistantMessageParts(message)).toEqual([
            { type: 'text', text: 'Compare ' },
            {
                type: 'reference',
                reference: {
                    kind: 'media',
                    projectId: 'p1',
                    id: 'asset-1',
                    title: 'launch final .jpg',
                },
            },
            { type: 'text', text: ' with ' },
            { type: 'reference', reference: second },
            { type: 'text', text: ' for ' },
            { type: 'reference', reference: post },
            { type: 'text', text: '.' },
        ])
        expect(splitAssistantMessageParts('')).toEqual([])
        expect(splitAssistantMessageParts('Plain text')).toEqual([
            { type: 'text', text: 'Plain text' },
        ])
    })
})
