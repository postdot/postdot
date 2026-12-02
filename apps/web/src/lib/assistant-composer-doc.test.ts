import { describe, expect, test } from 'bun:test'

import { assistantReferenceToken } from '@postdot/core'
import { closeHistory, history, redo, undo } from '@tiptap/pm/history'
import { Schema } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'

import {
    ASSISTANT_MEDIA_NODE,
    ASSISTANT_MENTION_NODE,
    assistantComposerBoldInputRegex,
    assistantComposerBoldPasteRegex,
    assistantComposerItalicInputRegex,
    assistantComposerItalicPasteRegex,
    assistantComposerStrikeInputRegex,
    detectMentionTrigger,
    isComposerLinkHref,
    hasUploadingAssistantMedia,
    isAssistantComposerDocEmpty,
    parseAssistantComposerDoc,
    serializeAssistantComposerDoc,
    settlePendingMediaTransaction,
    shouldPasteClipboardFiles,
    validateComposerMediaFile,
    type AssistantPendingUpload,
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

    test('round-trips explicit web links and leaves other brackets as text', () => {
        const raw =
            'Read [the **guide**](https://docs.example.com/a?b=1) and [x](ftp://host) or [y]'
        const doc = parseAssistantComposerDoc(raw)
        expect(serializeAssistantComposerDoc(doc)).toBe(raw)
        const linked = (doc.content?.[0]?.content ?? []).filter(node =>
            node.marks?.some(mark => mark.type === 'link')
        )
        expect(linked.map(node => node.text)).toEqual(['the ', 'guide'])
        expect(isComposerLinkHref('https://user:pw@example.com')).toBe(false)
        expect(isComposerLinkHref('javascript:alert(1)')).toBe(false)
    })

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

    test('round-trips titles with brackets, line breaks and edge whitespace', () => {
        const titles = ['a]b [c]', 'two\nlines\r\n', '  padded  ', '@[x](post:p1:y)']
        for (const title of titles) {
            const raw = `@[${assistantReferenceToken({ ...photoA, title })} and ${assistantReferenceToken({ ...post, title })}`
            const doc = parseAssistantComposerDoc(raw)
            expect(doc.content).toHaveLength(1)
            expect(doc.content?.[0]?.content?.map(node => node.type)).toEqual([
                'text',
                ASSISTANT_MEDIA_NODE,
                'text',
                ASSISTANT_MENTION_NODE,
            ])
            expect(doc.content?.[0]?.content?.[0]?.text).toBe('@[')
            expect(serializeAssistantComposerDoc(doc)).toBe(raw)
        }
    })

    test('pastes text instead of the image rendering that comes with it', () => {
        const clipboard = (data: Record<string, string>) => ({
            getData: (format: string) => data[format] ?? '',
        })
        expect(shouldPasteClipboardFiles(clipboard({}))).toBe(true)
        expect(shouldPasteClipboardFiles(clipboard({ 'text/plain': 'Quarterly results' }))).toBe(
            false
        )
        expect(
            shouldPasteClipboardFiles(
                clipboard({
                    'text/plain': 'Quarterly results',
                    'text/html':
                        '<html><head><style>p{}</style></head><body><!--StartFragment--><p>Quarterly <b>results</b></p><!--EndFragment--></body></html>',
                })
            )
        ).toBe(false)
        expect(
            shouldPasteClipboardFiles(
                clipboard({
                    'text/html':
                        '<meta charset="utf-8"><img src="https://example.test/a.png" alt="">',
                })
            )
        ).toBe(true)
        expect(
            shouldPasteClipboardFiles(
                clipboard({
                    'text/plain': 'https://example.test/a.png',
                    'text/html':
                        '<html><body><!--StartFragment--><img src="https://example.test/a.png"><!--EndFragment--></body></html>',
                })
            )
        ).toBe(true)
        expect(
            shouldPasteClipboardFiles(
                clipboard({ 'text/html': '<img src="a.png"><img src="b.png">' })
            )
        ).toBe(false)
        expect(
            shouldPasteClipboardFiles(clipboard({ 'text/html': '<p>Caption</p><img src="a.png">' }))
        ).toBe(false)
    })

    test('round-trips light markdown headings, emphasis, lists, quotes, code and interleaved chips', () => {
        const raw = [
            `## Launch plan for ${assistantReferenceToken(post)}`,
            `Keep it **short**, *clear*, ~~draft~~ and \`ready\` with ${assistantReferenceToken(photoA)}.`,
            '- First item with **bold**',
            '- Second item',
            '1. Schedule morning',
            '2. Verify afternoon',
            '> Quoted note',
            '```ts',
            'const ok = true',
            '```',
        ].join('\n')

        const doc = parseAssistantComposerDoc(raw)
        expect(doc.content?.map(block => block.type)).toEqual([
            'heading',
            'paragraph',
            'bulletList',
            'orderedList',
            'blockquote',
            'codeBlock',
        ])
        expect(doc.content?.[0]?.attrs).toEqual({ level: 2 })
        expect(serializeAssistantComposerDoc(doc)).toBe(raw)
    })

    test('preserves plain asterisks and unclosed fences without turning them into markdown', () => {
        const plain = 'Estimate 2 * 3 * 4 posts\n```not-closed'
        const doc = parseAssistantComposerDoc(plain)
        expect(doc.content?.map(block => block.type)).toEqual(['paragraph', 'paragraph'])
        expect(serializeAssistantComposerDoc(doc)).toBe(plain)
    })

    test('keeps hashtags, spaced asterisks and underscores as typed', () => {
        for (const plain of [
            '#launch day is here',
            '#1 tip: post early',
            'Estimate 2 * 3 * 4 posts',
            'a ** b ** c',
            'Call __init__ and _handle_ here',
            'x*y*z and a**b**c',
        ]) {
            const doc = parseAssistantComposerDoc(plain)
            expect(doc.content).toEqual([
                { type: 'paragraph', content: [{ type: 'text', text: plain }] },
            ])
            expect(serializeAssistantComposerDoc(doc)).toBe(plain)
        }
        expect(parseAssistantComposerDoc('## Launch').content?.[0]?.type).toBe('heading')
    })

    test('emphasis input rules need tight delimiters after a space or the line start', () => {
        expect(assistantComposerItalicInputRegex.exec('Keep it *clear*')?.[2]).toBe('clear')
        expect(assistantComposerBoldInputRegex.exec('**short**')?.[2]).toBe('short')
        expect(assistantComposerStrikeInputRegex.exec('a ~~draft~~')?.[2]).toBe('draft')
        expect(assistantComposerItalicInputRegex.exec('Estimate 2 * 3 *')).toBeNull()
        expect(assistantComposerItalicInputRegex.exec('x*y*')).toBeNull()
        expect(assistantComposerItalicInputRegex.exec('**bo*')).toBeNull()
        expect(assistantComposerBoldInputRegex.exec('a ** b **')).toBeNull()
        expect(assistantComposerStrikeInputRegex.exec('~~ a ~~')).toBeNull()
        expect('Rate 5 * 3 * 2 and *this*'.match(assistantComposerItalicPasteRegex)).toEqual([
            ' *this*',
        ])
        expect('2**3**4'.match(assistantComposerBoldPasteRegex)).toBeNull()
    })

    test('round-trips nested lists and blocks inside list items', () => {
        const raw = [
            '- Morning',
            '  - Instagram',
            '  - Threads',
            '- Evening',
            '  second paragraph',
            '9. Nine',
            '10. Ten',
            '    - nested under ten',
            '> - quoted item',
        ].join('\n')
        const doc = parseAssistantComposerDoc(raw)
        expect(doc.content?.map(block => block.type)).toEqual([
            'bulletList',
            'orderedList',
            'blockquote',
        ])
        const morning = doc.content?.[0]?.content?.[0]
        expect(morning?.content?.map(block => block.type)).toEqual(['paragraph', 'bulletList'])
        expect(doc.content?.[1]?.content?.[1]?.content?.map(block => block.type)).toEqual([
            'paragraph',
            'bulletList',
        ])
        expect(serializeAssistantComposerDoc(doc)).toBe(raw)
    })

    test('sends nothing for formatting without text, but keeps image-only messages', () => {
        expect(serializeAssistantComposerDoc(parseAssistantComposerDoc('- '))).toBe('')
        expect(serializeAssistantComposerDoc(parseAssistantComposerDoc('## '))).toBe('')
        expect(serializeAssistantComposerDoc(parseAssistantComposerDoc('```\n\n```'))).toBe('')
        const imageOnly = assistantReferenceToken(photoA)
        expect(serializeAssistantComposerDoc(parseAssistantComposerDoc(imageOnly))).toBe(imageOnly)
        const listedImage = `- ${assistantReferenceToken(photoB)}`
        expect(serializeAssistantComposerDoc(parseAssistantComposerDoc(listedImage))).toBe(
            listedImage
        )
    })

    test('detects empty state and nested uploading media across markdown blocks', () => {
        expect(isAssistantComposerDocEmpty(parseAssistantComposerDoc(''))).toBe(true)
        expect(isAssistantComposerDocEmpty(parseAssistantComposerDoc('## '))).toBe(false)
        expect(isAssistantComposerDocEmpty(parseAssistantComposerDoc('- '))).toBe(false)

        const nestedPending = {
            type: 'doc',
            content: [
                {
                    type: 'bulletList',
                    content: [
                        {
                            type: 'listItem',
                            content: [
                                {
                                    type: 'paragraph',
                                    content: [
                                        {
                                            type: ASSISTANT_MEDIA_NODE,
                                            attrs: {
                                                projectId: 'p1',
                                                id: 'pending-nested',
                                                title: 'photo.jpg',
                                                uploading: true,
                                                previewUrl: 'blob:2',
                                            },
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            ],
        }
        expect(hasUploadingAssistantMedia(nestedPending)).toBe(true)
    })
})

describe('upload placeholders and undo', () => {
    const schema = new Schema({
        nodes: {
            doc: { content: 'paragraph+' },
            paragraph: { content: 'inline*', group: 'block' },
            text: { group: 'inline' },
            [ASSISTANT_MEDIA_NODE]: {
                group: 'inline',
                inline: true,
                atom: true,
                attrs: {
                    projectId: { default: '' },
                    id: { default: '' },
                    title: { default: '' },
                    uploading: { default: false },
                    previewUrl: { default: null },
                },
            },
        },
    })
    const uploads = new Map<string, AssistantPendingUpload>()

    function insertPlaceholder(state: EditorState, id: string): EditorState {
        const node = schema.nodes[ASSISTANT_MEDIA_NODE]!.create({
            projectId: 'p1',
            id,
            title: 'photo.png',
            uploading: true,
            previewUrl: 'blob:1',
        })
        uploads.set(id, { status: 'uploading' })
        let next = state.apply(closeHistory(state.tr.insertText('See ')))
        next = next.apply(closeHistory(next.tr.insert(next.selection.from, node)))
        return next.apply(closeHistory(next.tr))
    }
    function run(state: EditorState, command: typeof undo): EditorState {
        let result = state
        command(state, (tr: Transaction) => {
            result = state.apply(tr)
        })
        return result
    }
    function settle(state: EditorState): EditorState {
        const tr = settlePendingMediaTransaction(state, uploads)
        return tr ? state.apply(tr) : state
    }
    const chips = (state: EditorState) => {
        const found: { id: string; uploading: boolean }[] = []
        state.doc.descendants(node => {
            if (node.type.name === ASSISTANT_MEDIA_NODE)
                found.push({ id: node.attrs.id, uploading: node.attrs.uploading })
        })
        return found
    }
    const fresh = () => EditorState.create({ schema, plugins: [history()] })

    test('resolving an upload is not an undo step', () => {
        uploads.clear()
        let state = insertPlaceholder(fresh(), 'pending-1')
        uploads.set('pending-1', { status: 'resolved', id: 'asset-1', title: 'photo.png' })
        state = settle(state)
        expect(chips(state)).toEqual([{ id: 'asset-1', uploading: false }])

        state = run(state, undo)
        expect(chips(state)).toEqual([])
        state = run(state, redo)
        expect(chips(state)).toEqual([{ id: 'asset-1', uploading: false }])
    })

    test('a placeholder brought back after its upload ended never stays uploading', () => {
        uploads.clear()
        let state = insertPlaceholder(fresh(), 'pending-2')
        state = run(state, undo)
        expect(chips(state)).toEqual([])
        // The upload finishes while its placeholder is undone.
        uploads.set('pending-2', { status: 'resolved', id: 'asset-2', title: 'photo.png' })
        expect(settlePendingMediaTransaction(state, uploads)).toBeNull()
        state = run(state, redo)
        expect(chips(state)).toEqual([{ id: 'pending-2', uploading: true }])
        state = settle(state)
        expect(chips(state)).toEqual([{ id: 'asset-2', uploading: false }])
        expect(hasUploadingAssistantMedia(state.doc.toJSON())).toBe(false)

        uploads.clear()
        let failed = insertPlaceholder(fresh(), 'pending-3')
        failed = run(failed, undo)
        uploads.set('pending-3', { status: 'failed' })
        failed = settle(run(failed, redo))
        expect(chips(failed)).toEqual([])

        // A running upload keeps its placeholder.
        uploads.clear()
        const running = insertPlaceholder(fresh(), 'pending-4')
        expect(settlePendingMediaTransaction(running, uploads)).toBeNull()
        // A placeholder nobody uploads (unknown id) is removed.
        uploads.clear()
        expect(chips(settle(running))).toEqual([])
    })
})
