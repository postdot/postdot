import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import { markdownToGhostHtml } from './markdown'
import {
    ghostChannelProfile,
    ghostChannelProfileValidationAdapter,
    readGhostPostOptionalContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [ghostChannelProfileValidationAdapter],
})

describe('Ghost channel profile', () => {
    it('maps a Postdot headline and body to a publishable post target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot post',
                body: { text: '# Hello Ghost', format: 'markdown' },
                media: [],
            },
            ghostChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot post',
            html: '# Hello Ghost',
            media: [],
        })
        expect(compiler.compile(ghostChannelProfile).ok).toBe(true)
    })

    it('preserves Ghost target options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                headline: 'Updated headline',
                body: { text: 'Updated body', format: 'plain_text' },
                media: [],
            },
            ghostChannelProfile,
            {
                title: 'Old headline',
                html: 'Old body',
                media: [],
                tags: ['release'],
                custom_excerpt: 'Concise summary',
                status: 'draft',
            }
        )

        expect(updated).toEqual({
            title: 'Updated headline',
            html: 'Updated body',
            media: [],
            tags: ['release'],
            custom_excerpt: 'Concise summary',
            status: 'draft',
        })
    })

    it('requires a title and body because Ghost posts cannot publish without them', () => {
        const compiled = compiler.compile(ghostChannelProfile)
        if (!compiled.ok) throw new Error('The Ghost profile must compile')

        expect(compiled.value.validate({ html: 'Body', media: [] })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ title: '  ', html: 'Body', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/title', code: 'ghost.text_blank' })],
        })
    })

    it('accepts Ghost options and rejects invalid tags, status, or blank fields', () => {
        const compiled = compiler.compile(ghostChannelProfile)
        if (!compiled.ok) throw new Error('The Ghost profile must compile')

        expect(
            compiled.value.validate({
                title: 'A complete Ghost post',
                html: '# Content',
                media: [],
                tags: ['release', 'Product News'],
                custom_excerpt: 'Summary for listings',
                status: 'draft',
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })

        expect(
            compiled.value.validate({
                title: 'Post',
                html: 'Body',
                media: [],
                tags: ['Release', 'release'],
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/tags/1', code: 'ghost.tags_duplicate' })],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                html: 'Body',
                media: [],
                tags: ['   '],
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/tags/0', code: 'ghost.tag_invalid' })],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                html: 'Body',
                media: [],
                custom_excerpt: '   ',
            })
        ).toMatchObject({
            ok: false,
            issues: [
                expect.objectContaining({ path: '/custom_excerpt', code: 'ghost.text_blank' }),
            ],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                html: 'Body',
                media: [],
                status: 'scheduled',
            })
        ).toMatchObject({ ok: false })
    })

    it('reads optional Ghost content defensively', () => {
        expect(
            readGhostPostOptionalContent({
                status: 'published',
                tags: ['release'],
                custom_excerpt: 'Summary',
            })
        ).toEqual({
            ok: true,
            options: { status: 'published', tags: ['release'], customExcerpt: 'Summary' },
        })
        expect(readGhostPostOptionalContent({ status: 'pending' })).toEqual({
            ok: false,
            message: 'The Ghost post status is invalid',
        })
        expect(readGhostPostOptionalContent({ tags: [1] })).toEqual({
            ok: false,
            message: 'The Ghost tags list must contain strings only',
        })
    })
})

describe('Markdown to Ghost HTML', () => {
    it('renders headings, quotes, code, images and emphasis', () => {
        expect(
            markdownToGhostHtml(
                [
                    '## Next steps',
                    '',
                    '> Ship it <later>',
                    '',
                    '```ts',
                    'const x = 1 < 2',
                    '```',
                    '',
                    '![Chart](https://cdn.example.test/chart.png) and *quiet* ~~old~~ `code()`',
                    '',
                    '---',
                ].join('\n')
            )
        ).toBe(
            [
                '<h2>Next steps</h2>',
                '<blockquote><p>Ship it &lt;later&gt;</p></blockquote>',
                '<pre><code class="language-ts">const x = 1 &lt; 2</code></pre>',
                '<p><img src="https://cdn.example.test/chart.png" alt="Chart"> and <em>quiet</em> <del>old</del> <code>code()</code></p>',
                '<hr>',
            ].join('\n')
        )
    })

    it('keeps unsafe link targets as plain text', () => {
        expect(markdownToGhostHtml('[Click](javascript:alert(1))')).toBe(
            '<p>[Click](javascript:alert(1))</p>'
        )
    })

    it('turns plain text into escaped paragraphs', () => {
        expect(markdownToGhostHtml('One paragraph.\nStill one.\n\nSecond <b>one</b>.')).toBe(
            '<p>One paragraph.\nStill one.</p>\n<p>Second &lt;b&gt;one&lt;/b&gt;.</p>'
        )
    })
})
