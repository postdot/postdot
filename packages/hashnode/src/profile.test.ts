import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    hashnodeChannelProfile,
    hashnodeChannelProfileValidationAdapter,
    readHashnodePostOptionalContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [hashnodeChannelProfileValidationAdapter],
})

describe('Hashnode channel profile', () => {
    it('maps a Postdot headline and body to a publishable post target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot post',
                body: { text: '# Hello Hashnode', format: 'markdown' },
                media: [],
            },
            hashnodeChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot post',
            content_markdown: '# Hello Hashnode',
            media: [],
        })
        expect(compiler.compile(hashnodeChannelProfile).ok).toBe(true)
    })

    it('preserves Hashnode target options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                headline: 'Updated headline',
                body: { text: 'Updated body', format: 'plain_text' },
                media: [],
            },
            hashnodeChannelProfile,
            {
                title: 'Old headline',
                content_markdown: 'Old body',
                media: [],
                subtitle: 'A subtitle',
                tags: ['release'],
                original_article_url: 'https://origin.example.com/post',
            }
        )

        expect(updated).toEqual({
            title: 'Updated headline',
            content_markdown: 'Updated body',
            media: [],
            subtitle: 'A subtitle',
            tags: ['release'],
            original_article_url: 'https://origin.example.com/post',
        })
    })

    it('requires a title and body because Hashnode posts cannot publish without them', () => {
        const compiled = compiler.compile(hashnodeChannelProfile)
        if (!compiled.ok) throw new Error('The Hashnode profile must compile')

        expect(compiled.value.validate({ content_markdown: 'Body', media: [] })).toMatchObject({
            ok: false,
        })
        expect(
            compiled.value.validate({ title: '  ', content_markdown: 'Body', media: [] })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/title', code: 'hashnode.text_blank' })],
        })
    })

    it('accepts Hashnode options and rejects invalid tags, subtitle, or canonical URL', () => {
        const compiled = compiler.compile(hashnodeChannelProfile)
        if (!compiled.ok) throw new Error('The Hashnode profile must compile')

        expect(
            compiled.value.validate({
                title: 'A complete Hashnode post',
                content_markdown: '# Content',
                media: [],
                subtitle: 'A subtitle',
                tags: ['release', 'Product News'],
                original_article_url: 'https://origin.example.com/post',
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })

        expect(
            compiled.value.validate({
                title: 'Post',
                content_markdown: 'Body',
                media: [],
                tags: ['Release', 'release'],
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/tags/1', code: 'hashnode.tags_duplicate' })],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                content_markdown: 'Body',
                media: [],
                tags: ['   '],
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/tags/0', code: 'hashnode.tag_invalid' })],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                content_markdown: 'Body',
                media: [],
                subtitle: '   ',
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/subtitle', code: 'hashnode.text_blank' })],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                content_markdown: 'Body',
                media: [],
                original_article_url: 'ftp://example.com/post',
            })
        ).toMatchObject({
            ok: false,
            issues: [
                expect.objectContaining({
                    path: '/original_article_url',
                    code: 'hashnode.original_url_invalid',
                }),
            ],
        })
    })

    it('reads optional Hashnode content defensively', () => {
        expect(
            readHashnodePostOptionalContent({
                subtitle: 'A subtitle',
                tags: ['release'],
                original_article_url: 'https://origin.example.com/post',
            })
        ).toEqual({
            ok: true,
            options: {
                subtitle: 'A subtitle',
                tags: ['release'],
                originalArticleUrl: 'https://origin.example.com/post',
            },
        })
        expect(readHashnodePostOptionalContent({ subtitle: 42 })).toEqual({
            ok: false,
            message: 'The Hashnode subtitle must be a string',
        })
        expect(readHashnodePostOptionalContent({ tags: [1] })).toEqual({
            ok: false,
            message: 'The Hashnode tags list must contain strings only',
        })
        expect(readHashnodePostOptionalContent({ original_article_url: 42 })).toEqual({
            ok: false,
            message: 'The Hashnode original article URL must be a string',
        })
    })
})
