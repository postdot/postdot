import { describe, expect, test } from 'bun:test'

import { getSchema } from '@tiptap/core'

import {
    editorExtensions,
    markdownCodec,
    plainDocument,
    plainSelectionOffsets,
    plainText,
    requiresSourceMode,
} from './configuration'

describe('experimental editor publishing formats', () => {
    test('preserves plain text whitespace, delimiters and Unicode without interpreting syntax', () => {
        for (const text of [
            '',
            '\n\n',
            '  **literal**\n\n😀 café\n',
            'https://example.com/?a=1&b=2',
        ]) {
            expect(plainText(plainDocument(text))).toBe(text)
        }
    })

    test('uses Discord underline and spoiler delimiters rather than generic Markdown', () => {
        const codec = markdownCodec('discord')
        const document = codec.parse('__underlined__ and ||spoiler|| and **bold**')
        expect(JSON.stringify(document)).toContain('discordUnderline')
        expect(JSON.stringify(document)).toContain('discordSpoiler')
        const output = codec.serialize(document)
        expect(output).toContain('__underlined__')
        expect(output).toContain('||spoiler||')
        expect(codec.parse(output)).toEqual(document)
    })

    test('keeps unsupported imported content in source mode', () => {
        expect(requiresSourceMode('article', '![Photo](https://example.com/image.png)')).toBe(false)
        expect(requiresSourceMode('article', '![Photo](data:image/png;base64,AAAA)')).toBe(true)
        expect(requiresSourceMode('discord', '![Photo](https://example.com/image.png)')).toBe(true)
        expect(requiresSourceMode('article', '<strong>HTML</strong>')).toBe(true)
        expect(
            requiresSourceMode('article', 'Before ![Photo](https://example.com/photo.png) after')
        ).toBe(true)
        expect(requiresSourceMode('discord', '## Title')).toBe(true)
        expect(requiresSourceMode('discord', '[Link](https://example.com)')).toBe(true)
        expect(requiresSourceMode('article', '## Title')).toBe(false)
        expect(requiresSourceMode('discord', 'https://example.com')).toBe(false)
        expect(requiresSourceMode('plain', '**literal**')).toBe(false)
    })

    test('keeps extra blank lines in source mode, where the document would collapse them', () => {
        // Switch to an article channel and back (audit P12): one blank line survives every
        // profile, a deliberate second one only survives the source field.
        const oneBlankLine = 'First paragraph.\n\nSecond paragraph.'
        expect(
            markdownCodec('article').serialize(markdownCodec('article').parse(oneBlankLine))
        ).toBe(oneBlankLine)
        expect(requiresSourceMode('article', oneBlankLine)).toBe(false)
        expect(requiresSourceMode('discord', oneBlankLine)).toBe(false)
        const doubleBlankLine = 'First paragraph.\n\n\nSecond paragraph.'
        expect(
            markdownCodec('article').serialize(markdownCodec('article').parse(doubleBlankLine))
        ).toBe(oneBlankLine)
        expect(requiresSourceMode('article', doubleBlankLine)).toBe(true)
        expect(requiresSourceMode('discord', doubleBlankLine)).toBe(true)
        expect(requiresSourceMode('article', 'First\n\n\n\n\nSecond')).toBe(true)
        expect(requiresSourceMode('article', 'First\n \n \nSecond')).toBe(true)
        expect(requiresSourceMode('plain', doubleBlankLine)).toBe(false)
    })

    test('protects native Discord quotes, mentions and emoji outside code', () => {
        for (const text of [
            '>>> Quote\nnext',
            'Before\n\n>>> Quote\nnext',
            '<@123456789012345678>',
            '**<@!123456789012345678>**',
            '||<@&123456789012345678>||',
            '<#123456789012345678>',
            '<:wave:123456789012345678>',
            '<a:wave:123456789012345678>',
        ]) {
            expect(requiresSourceMode('discord', text)).toBe(true)
        }
        for (const text of [
            '> Ordinary quote',
            '`<@123456789012345678>`',
            '```\n>>> Quote\n<@123456789012345678>\n```',
            '\\<@123456789012345678>',
            '\\>>> Literal',
            '**bold** __underline__ ||spoiler||',
        ]) {
            expect(requiresSourceMode('discord', text)).toBe(false)
        }
        expect(requiresSourceMode('article', '>>> Quote')).toBe(false)
        expect(requiresSourceMode('plain', '<@123456789012345678>')).toBe(false)
    })

    test('round-trips external image addresses and escaped descriptions', () => {
        const codec = markdownCodec('article')
        const doc = {
            type: 'doc',
            content: [
                {
                    type: 'image',
                    attrs: {
                        src: 'https://example.com/photo(1).png?width=300&height=200',
                        alt: 'A [landscape]',
                        title: 'The "view"',
                    },
                },
            ],
        }
        const parsed = codec.parse(codec.serialize(doc))
        expect(parsed.content?.[0]?.attrs).toMatchObject(doc.content[0]?.attrs ?? {})
    })

    test('isolates the dialects even after several manager instances', () => {
        const article = markdownCodec('article')
        markdownCodec('discord')
        markdownCodec('discord')
        expect(JSON.stringify(article.parse('__bold__'))).toContain('bold')
        expect(JSON.stringify(article.parse('__bold__'))).not.toContain('discordUnderline')
        expect(article.serialize(article.parse('||literal||'))).toContain('||literal||')
    })

    test('maps plain document selections to plain text offsets', () => {
        const schema = getSchema(editorExtensions('plain'))
        const doc = (text: string) => schema.nodeFromJSON(plainDocument(text))

        // Document positions count paragraph boundaries: the first text starts at
        // position 1 in the first paragraph and at 8 after "hello\n".
        const single = doc('hello brave world')
        expect(plainSelectionOffsets(single, 1, 6)).toEqual({ start: 0, end: 5 })
        expect(plainSelectionOffsets(single, 1, 18)).toEqual({ start: 0, end: 17 })
        expect(plainSelectionOffsets(single, 6, 6)).toBeNull()

        const multi = doc('hello\nbrave')
        const second = plainSelectionOffsets(multi, 8, 13)
        expect(second).toEqual({ start: 6, end: 11 })
        expect('hello\nbrave'.slice(second?.start, second?.end)).toBe('brave')
        const spanning = plainSelectionOffsets(multi, 5, 9)
        expect(spanning).toEqual({ start: 4, end: 7 })
        expect('hello\nbrave'.slice(spanning?.start, spanning?.end)).toBe('o\nb')

        // An empty paragraph still owns its newline in the plain text.
        expect(plainSelectionOffsets(doc('hello\n\nworld'), 10, 15)).toEqual({
            start: 7,
            end: 12,
        })

        // A selection starting between paragraphs cannot be placed without guessing
        // whether the newline is selected, so it fails closed to the whole field.
        expect(plainSelectionOffsets(multi, 7, 13)).toBeNull()
    })

    test('maps a plain selection across a hard break, and refuses rich documents', () => {
        const schema = getSchema(editorExtensions('plain'))
        const broken = schema.nodeFromJSON({
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        { type: 'text', text: 'ab' },
                        { type: 'hardBreak' },
                        { type: 'text', text: 'cd' },
                    ],
                },
            ],
        })
        expect(plainSelectionOffsets(broken, 4, 6)).toEqual({ start: 3, end: 5 })

        // Formatted documents serialize with delimiters the document positions do not
        // count, so their selections never become string offsets.
        const articleSchema = getSchema(editorExtensions('article'))
        const rich = articleSchema.nodeFromJSON({
            type: 'doc',
            content: [
                {
                    type: 'heading',
                    attrs: { level: 2 },
                    content: [{ type: 'text', text: 'Title' }],
                },
                { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] },
            ],
        })
        expect(plainSelectionOffsets(rich, 8, 12)).toBeNull()
    })

    test('preserves supported article structures through repeated conversions', () => {
        const codec = markdownCodec('article')
        const document = codec.parse(
            '## Title\n\n- One\n- Two\n\n> Quote\n\n```js\nconst x = 1\n```\n\n[Link](https://example.com)'
        )
        const output = codec.serialize(document)
        expect(codec.parse(output)).toEqual(document)
        expect(output).toContain('## Title')
        expect(output).toContain('https://example.com')
    })
})
