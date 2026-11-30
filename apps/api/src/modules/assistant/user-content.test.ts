import { describe, expect, test } from 'bun:test'

import { assistantReferenceToken } from '@postdot/core'

import {
    assistantMessageMedia,
    buildAssistantUserContent,
    limitHistoryImages,
    loadAssistantMediaImage,
    loadAssistantMessageImages,
    type AssistantImageLoad,
} from './user-content'
import { renderEntry } from './view'

const title = (name: string) => `<untrusted_data source="reference_title">${name}</untrusted_data>`

const image = (data: string, mimeType = 'image/webp', bytes = data.length): AssistantImageLoad => ({
    image: { data, mimeType, bytes },
})

describe('assistant interleaved user content', () => {
    const first = { kind: 'media', projectId: 'p1', id: 'img-1', title: 'before.jpg' } as const
    const second = { kind: 'media', projectId: 'p1', id: 'img-2', title: 'after.png' } as const
    const post = { kind: 'post', projectId: 'p1', id: 'post-1', title: 'Launch' } as const
    const context = '[Studio context: project p1]\n'

    test('returns a plain string when no images are sent', () => {
        const reply = `Check ${assistantReferenceToken(post)} and ${assistantReferenceToken(first)}.`
        expect(buildAssistantUserContent({ context, choicePrefix: '', reply, images: null })).toBe(
            `${context}${reply}`
        )
    })

    test('interleaves text and image blocks in exact message order and round-trips through view.renderEntry', () => {
        const reply = `Compare ${assistantReferenceToken(first)} with ${assistantReferenceToken(second)} for ${assistantReferenceToken(post)}.`
        const content = buildAssistantUserContent({
            context,
            choicePrefix: '',
            reply,
            images: new Map([
                ['p1:img-1', image('first', 'image/jpeg')],
                ['p1:img-2', image('second', 'image/png')],
            ]),
        })
        expect(content).toEqual([
            { type: 'text', text: `${context}Compare ${assistantReferenceToken(first)}` },
            { type: 'image', data: 'first', mimeType: 'image/jpeg' },
            { type: 'text', text: ` with ${assistantReferenceToken(second)}` },
            { type: 'image', data: 'second', mimeType: 'image/png' },
            { type: 'text', text: ` for ${assistantReferenceToken(post)}.` },
        ])
        expect(
            renderEntry({ id: '11', kind: 'pi.user', model: [{ role: 'user', content }] })
        ).toEqual({ id: '11', role: 'user', text: reply })
    })

    test('names skipped images on a note line that the history view hides', () => {
        const odd = { ...first, id: 'img-3', title: 'a [b]\nc.jpg' } as const
        const reply = `${assistantReferenceToken(first)} ${assistantReferenceToken(odd)} ${assistantReferenceToken(second)}`
        const content = buildAssistantUserContent({
            context,
            choicePrefix: '',
            reply,
            images: new Map([
                ['p1:img-1', { skipped: 'preview_not_ready' }],
                ['p1:img-3', { skipped: 'too_large' }],
                ['p1:img-2', image('second')],
            ]),
        })
        const parts = content as { type: string; text?: string }[]
        expect(parts[0]?.text).toStartWith(
            `${context}[Studio note: images not shown to you: ${title('before.jpg')} (its preview is not ready yet), ${title('a b c.jpg')} (its preview is too large)]\n`
        )
        expect(
            renderEntry({ id: '12', kind: 'pi.user', model: [{ role: 'user', content }] })
        ).toEqual({ id: '12', role: 'user', text: reply })

        const allSkipped = buildAssistantUserContent({
            context,
            choicePrefix: '',
            reply: assistantReferenceToken(first),
            images: new Map([['p1:img-1', { skipped: 'unavailable' }]]),
        })
        expect(typeof allSkipped).toBe('string')
        expect(
            renderEntry({
                id: '13',
                kind: 'pi.user',
                model: [{ role: 'user', content: allSkipped }],
            })
        ).toEqual({ id: '13', role: 'user', text: assistantReferenceToken(first) })
    })

    test('stays silent for media that is not an image', () => {
        const video = { kind: 'media', projectId: 'p1', id: 'vid-1', title: 'clip.mp4' } as const
        const reply = `Attach ${assistantReferenceToken(video)} to the draft.`
        expect(
            buildAssistantUserContent({
                context,
                choicePrefix: '',
                reply,
                images: new Map([['p1:vid-1', { skipped: 'not_image' }]]),
            })
        ).toBe(`${context}${reply}`)
    })

    test('caps the number of images and the total bytes per message', () => {
        const refs = Array.from({ length: 4 }, (_, index) => ({
            kind: 'media' as const,
            projectId: 'p1',
            id: `img-${index}`,
            title: `${index}.png`,
        }))
        const reply = [...refs, refs[0]!].map(assistantReferenceToken).join(' ')
        const listed = assistantMessageMedia(reply, 3)
        expect(listed.map(item => item.id)).toEqual(['img-0', 'img-1', 'img-2'])

        const content = buildAssistantUserContent({
            context,
            choicePrefix: '',
            reply,
            images: new Map([
                ['p1:img-0', image('a', 'image/png', 6)],
                ['p1:img-1', image('b', 'image/png', 6)],
                ['p1:img-2', image('c', 'image/png', 6)],
            ]),
            maxTotalBytes: 12,
        })
        const parts = content as { type: string; data?: string; text?: string }[]
        // The repeated first image is sent again without counting twice.
        expect(parts.filter(part => part.type === 'image').map(part => part.data)).toEqual([
            'a',
            'b',
            'a',
        ])
        expect(parts[0]?.text).toContain(
            `${title('2.png')} (this message already carries the maximum of images), ${title('3.png')} (this message already carries the maximum of images)`
        )
    })

    test('loads images in parallel and skips a read that times out', async () => {
        const started: string[] = []
        let aborted = false
        const loads = await loadAssistantMessageImages(
            [first, second],
            async (reference, signal) => {
                started.push(reference.id)
                if (reference.id === 'img-1') {
                    signal.addEventListener('abort', () => {
                        aborted = true
                    })
                    return new Promise<AssistantImageLoad>(() => {})
                }
                return image('second')
            },
            30
        )
        expect(started).toEqual(['img-1', 'img-2'])
        expect(aborted).toBe(true)
        expect(loads.get('p1:img-1')).toEqual({ skipped: 'unavailable' })
        expect(loads.get('p1:img-2')).toEqual(image('second'))
    })

    test('keeps images only in the latest user messages', () => {
        const user = (text: string) => ({
            role: 'user',
            content: [
                { type: 'text', text },
                { type: 'image', data: text, mimeType: 'image/png' },
            ],
        })
        const messages = [
            user('one'),
            { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
            user('two'),
            { role: 'user', content: 'plain' },
            user('three'),
        ]
        const limited = limitHistoryImages(messages)
        const imagesOf = (message: { content: unknown }) =>
            Array.isArray(message.content)
                ? message.content.filter((part: { type: string }) => part.type === 'image').length
                : 0
        expect(limited.map(imagesOf)).toEqual([0, 0, 0, 0, 1])
        expect(limited[0]?.content).toEqual([{ type: 'text', text: 'one' }])
        expect(limitHistoryImages(messages, 3).map(imagesOf)).toEqual([0, 0, 1, 0, 1])
    })
})

describe('loadAssistantMediaImage', () => {
    const reference = { kind: 'media', projectId: 'p1', id: 'img-2', title: 'after.png' } as const
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3])
    const preview = {
        kind: 'derived',
        state: 'ready',
        processorId: 'postdot-image-preview',
        processorVersion: '1',
        recipeJson: JSON.stringify({ variant: 'preview', placeholder: 'x' }),
        byteSize: webp.byteLength,
        sha256: 'preview-sha',
    }
    const original = { kind: 'original', state: 'ready', family: 'image', sha256: 'original-sha' }
    const serve =
        (
            representations: readonly object[],
            content: () => Response = () =>
                new Response(webp, {
                    headers: { 'content-type': 'image/webp', etag: '"preview-sha"' },
                })
        ) =>
        async (request: Request) => {
            const url = new URL(request.url)
            if (url.pathname.endsWith('/content')) return content()
            return Response.json({ asset: {}, representations })
        }

    test('reads the preview variant with the person’s token', async () => {
        const urls: string[] = []
        let authorization = ''
        const loaded = await loadAssistantMediaImage(
            reference,
            'http://localhost',
            'secret-token',
            async request => {
                urls.push(request.url)
                authorization = request.headers.get('authorization') ?? ''
                return serve([original, preview])(request)
            }
        )
        expect(urls).toEqual([
            'http://localhost/api/projects/p1/media/img-2',
            'http://localhost/api/projects/p1/media/img-2/content?variant=preview',
        ])
        expect(authorization).toBe('Bearer secret-token')
        expect(loaded).toEqual({
            image: {
                data: Buffer.from(webp).toString('base64'),
                mimeType: 'image/webp',
                bytes: webp.byteLength,
            },
        })
    })

    test('never falls back to the original file', async () => {
        expect(
            await loadAssistantMediaImage(reference, 'http://localhost', 't', serve([original]))
        ).toEqual({ skipped: 'preview_not_ready' })
        expect(
            await loadAssistantMediaImage(
                reference,
                'http://localhost',
                't',
                serve([original, { ...preview, state: 'reserved' }])
            )
        ).toEqual({ skipped: 'preview_not_ready' })
        // The content route served another representation than the listed preview.
        expect(
            await loadAssistantMediaImage(
                reference,
                'http://localhost',
                't',
                serve(
                    [original, preview],
                    () =>
                        new Response(webp, {
                            headers: { 'content-type': 'image/png', etag: '"original-sha"' },
                        })
                )
            )
        ).toEqual({ skipped: 'preview_not_ready' })
    })

    test('skips videos, missing media and oversized previews', async () => {
        expect(
            await loadAssistantMediaImage(
                reference,
                'http://localhost',
                't',
                serve([{ ...original, family: 'video' }, preview])
            )
        ).toEqual({ skipped: 'not_image' })
        expect(
            await loadAssistantMediaImage(
                reference,
                'http://localhost',
                't',
                async () => new Response(null, { status: 404 })
            )
        ).toEqual({ skipped: 'unavailable' })
        expect(
            await loadAssistantMediaImage(
                reference,
                'http://localhost',
                't',
                serve([original, preview]),
                undefined,
                4
            )
        ).toEqual({ skipped: 'too_large' })
        expect(
            await loadAssistantMediaImage(
                reference,
                'http://localhost',
                't',
                serve([original, { ...preview, byteSize: null }]),
                undefined,
                4
            )
        ).toEqual({ skipped: 'too_large' })
    })
})
