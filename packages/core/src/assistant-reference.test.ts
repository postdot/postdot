import { describe, expect, test } from 'bun:test'

import {
    assistantReferenceToken,
    parseAssistantReferences,
    splitAssistantAttachments,
    withAssistantAttachments,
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
        expect(token).toBe('@[launch [final .jpg](media:p1:asset-1)')
        expect(parseAssistantReferences(`See ${token}`)).toEqual([
            { kind: 'media', projectId: 'p1', id: 'asset-1', title: 'launch [final .jpg' },
        ])
    })

    test('appends attachments on their own line and splits them back', () => {
        const message = withAssistantAttachments('Use this for the post', [
            photo,
            { kind: 'media', projectId: 'p1', id: 'asset-2', title: 'clip.mp4' },
        ])
        expect(message.split('\n')).toHaveLength(3)
        const split = splitAssistantAttachments(message)
        expect(split.text).toBe('Use this for the post')
        expect(split.attachments.map(item => item.id)).toEqual(['asset-1', 'asset-2'])
    })

    test('allows a message made only of attachments', () => {
        const message = withAssistantAttachments('', [photo])
        expect(splitAssistantAttachments(message)).toMatchObject({
            text: '',
            attachments: [{ id: 'asset-1' }],
        })
    })

    test('keeps a last line that mixes text and references as text', () => {
        const text = `Compare with ${assistantReferenceToken(photo)}`
        expect(splitAssistantAttachments(text)).toEqual({ text, attachments: [] })
        expect(withAssistantAttachments('Hello', [])).toBe('Hello')
    })
})
