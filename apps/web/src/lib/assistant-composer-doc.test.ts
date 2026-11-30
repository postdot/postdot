import { describe, expect, test } from 'bun:test'

import { assistantReferenceToken } from '@postdot/core'

import {
    ASSISTANT_MEDIA_NODE,
    ASSISTANT_MENTION_NODE,
    detectMentionTrigger,
    hasUploadingAssistantMedia,
    parseAssistantComposerDoc,
    serializeAssistantComposerDoc,
    validateComposerMediaFile,
} from './assistant-composer-doc'

describe('assistant composer document codec', () => {
    const post = { kind: 'post', projectId: 'p1', id: 'post-1', title: 'Spring launch' } as const
    const channel = {
        kind: 'channel',
        projectId: 'p1',
        id: 'chan-2',
        title: 'Newsletter',
    } as const
    const photoA = { kind: 'media', projectId: 'p1', id: 'img-1', title: 'before.jpg' } as const
    const photoB = { kind: 'media', projectId: 'p1', id: 'img-2', title: 'after.png' } as const

    test('round-trips multiline text with interleaved mentions and inline images', () => {
        const raw = [
            `Compare ${assistantReferenceToken(photoA)} with ${assistantReferenceToken(photoB)}`,
            `for ${assistantReferenceToken(post)} on ${assistantReferenceToken(channel)}.`,
            '',
            'Keep the tone short.',
        ].join('\n')

        const doc = parseAssistantComposerDoc(raw)
        expect(doc.content).toHaveLength(4)
        expect(doc.content?.[0]?.content?.map(node => node.type)).toEqual([
            'text',
            ASSISTANT_MEDIA_NODE,
            'text',
            ASSISTANT_MEDIA_NODE,
        ])
        expect(doc.content?.[1]?.content?.map(node => node.type)).toEqual([
            'text',
            ASSISTANT_MENTION_NODE,
            'text',
            ASSISTANT_MENTION_NODE,
            'text',
        ])
        expect(serializeAssistantComposerDoc(doc)).toBe(raw)
    })

    test('handles empty string and pending uploads without emitting temporary ids', () => {
        expect(serializeAssistantComposerDoc(parseAssistantComposerDoc(''))).toBe('')
        const pendingDoc = {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        { type: 'text', text: 'Uploading ' },
                        {
                            type: ASSISTANT_MEDIA_NODE,
                            attrs: {
                                projectId: 'p1',
                                id: 'pending-1',
                                title: 'photo.jpg',
                                uploading: true,
                                previewUrl: 'blob:1',
                            },
                        },
                        { type: 'text', text: ' now' },
                    ],
                },
            ],
        }
        expect(hasUploadingAssistantMedia(pendingDoc)).toBe(true)
        expect(serializeAssistantComposerDoc(pendingDoc)).toBe('Uploading  now')
    })

    test('detects @ mention triggers at start, after whitespace, and after inline chips', () => {
        expect(detectMentionTrigger('@')).toEqual({ query: '', tokenLength: 1 })
        expect(detectMentionTrigger('Check @Dec')).toEqual({ query: 'Dec', tokenLength: 4 })
        expect(detectMentionTrigger('\0@News')).toEqual({ query: 'News', tokenLength: 5 })
        expect(detectMentionTrigger('email@example.com')).toBeNull()
        expect(detectMentionTrigger('Check @a\0b')).toBeNull()
    })

    test('validates dropped/pasted media files against upload policy', () => {
        const policy = {
            allowedContentTypes: ['image/jpeg', 'image/png', 'video/*'],
            maxFileSize: 1024,
        }
        expect(
            validateComposerMediaFile({ name: 'a.jpg', type: 'image/jpeg', size: 512 }, policy)
        ).toEqual({ ok: true })
        expect(
            validateComposerMediaFile({ name: 'clip.mp4', type: 'video/mp4', size: 1024 }, policy)
        ).toEqual({ ok: true })
        expect(
            validateComposerMediaFile({ name: 'big.jpg', type: 'image/jpeg', size: 2048 }, policy)
        ).toEqual({ ok: false, reason: 'size' })
        expect(
            validateComposerMediaFile(
                { name: 'doc.pdf', type: 'application/pdf', size: 100 },
                policy
            )
        ).toEqual({ ok: false, reason: 'type' })
    })
})
