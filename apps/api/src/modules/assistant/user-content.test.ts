import { describe, expect, test } from 'bun:test'

import { assistantReferenceToken } from '@postdot/core'

import { buildAssistantUserContent, loadAssistantMediaImage } from './user-content'
import { renderEntry } from './view'

describe('assistant interleaved user content', () => {
    const first = { kind: 'media', projectId: 'p1', id: 'img-1', title: 'before.jpg' } as const
    const second = { kind: 'media', projectId: 'p1', id: 'img-2', title: 'after.png' } as const
    const post = { kind: 'post', projectId: 'p1', id: 'post-1', title: 'Launch' } as const

    test('returns a plain string when no media references are present', async () => {
        const reply = `Check ${assistantReferenceToken(post)} before tomorrow.`
        const content = await buildAssistantUserContent(
            '[Studio context: p1]\n',
            reply,
            async () => {
                throw new Error('should not load media')
            }
        )
        expect(content).toBe(`[Studio context: p1]\n${reply}`)
    })

    test('interleaves text and image blocks in exact message order and round-trips through view.renderEntry', async () => {
        const reply = `Compare ${assistantReferenceToken(first)} with ${assistantReferenceToken(second)} for ${assistantReferenceToken(post)}.`
        const firstData = Buffer.from('first-image').toString('base64')
        const secondData = Buffer.from('second-image').toString('base64')
        const calls: string[] = []
        const content = await buildAssistantUserContent(
            '[Studio context: project p1]\n',
            reply,
            async reference => {
                calls.push(reference.id)
                if (reference.id === 'img-1') return { data: firstData, mimeType: 'image/jpeg' }
                if (reference.id === 'img-2') return { data: secondData, mimeType: 'image/png' }
                return null
            }
        )

        expect(calls).toEqual(['img-1', 'img-2'])
        expect(content).toEqual([
            {
                type: 'text',
                text: `[Studio context: project p1]\nCompare ${assistantReferenceToken(first)}`,
            },
            { type: 'image', data: firstData, mimeType: 'image/jpeg' },
            { type: 'text', text: ` with ${assistantReferenceToken(second)}` },
            { type: 'image', data: secondData, mimeType: 'image/png' },
            { type: 'text', text: ` for ${assistantReferenceToken(post)}.` },
        ])

        expect(
            renderEntry({
                id: '11',
                kind: 'pi.user',
                model: [{ role: 'user', content }],
            })
        ).toEqual({
            id: '11',
            role: 'user',
            text: reply,
        })
    })

    test('falls back to a plain string when media cannot be loaded as an image', async () => {
        const video = { kind: 'media', projectId: 'p1', id: 'vid-1', title: 'clip.mp4' } as const
        const reply = `Attach ${assistantReferenceToken(video)} to the draft.`
        const content = await buildAssistantUserContent(
            '[Studio context: p1]\n',
            reply,
            async () => null
        )
        expect(content).toBe(`[Studio context: p1]\n${reply}`)
    })

    test('deduplicates repeated image fetches and respects maxImages', async () => {
        let loads = 0
        const reply = `${assistantReferenceToken(first)} then ${assistantReferenceToken(first)} then ${assistantReferenceToken(second)}`
        const content = await buildAssistantUserContent(
            '[Studio context: p1]\n',
            reply,
            async reference => {
                loads++
                return { data: reference.id, mimeType: 'image/jpeg' }
            },
            2
        )
        expect(loads).toBe(1)
        expect(Array.isArray(content)).toBe(true)
        const parts = content as { type: string; data?: string; text?: string }[]
        expect(parts.filter(part => part.type === 'image')).toHaveLength(2)
        expect(parts.at(-1)).toEqual({
            type: 'text',
            text: ` then ${assistantReferenceToken(second)}`,
        })
    })

    test('loadAssistantMediaImage enforces auth, supported image types and byte limit', async () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
        let requestedUrl = ''
        let authHeader = ''
        const loaded = await loadAssistantMediaImage(
            second,
            'http://localhost',
            'secret-token',
            async request => {
                requestedUrl = request.url
                authHeader = request.headers.get('authorization') ?? ''
                return new Response(png, {
                    status: 200,
                    headers: { 'content-type': 'image/png; charset=binary' },
                })
            }
        )
        expect(requestedUrl).toBe(
            'http://localhost/api/projects/p1/media/img-2/content?variant=preview'
        )
        expect(authHeader).toBe('Bearer secret-token')
        expect(loaded).toEqual({
            data: Buffer.from(png).toString('base64'),
            mimeType: 'image/png',
        })

        // Non-image content types return null.
        const rejectedVideo = await loadAssistantMediaImage(
            first,
            'http://localhost',
            'secret-token',
            async () => new Response(png, { headers: { 'content-type': 'video/mp4' } })
        )
        expect(rejectedVideo).toBeNull()

        // Oversized responses return null.
        const rejectedLarge = await loadAssistantMediaImage(
            first,
            'http://localhost',
            'secret-token',
            async () =>
                new Response(new Uint8Array(64), { headers: { 'content-type': 'image/jpeg' } }),
            32
        )
        expect(rejectedLarge).toBeNull()
    })
})
