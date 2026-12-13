import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    wordpressChannelProfile,
    wordpressChannelProfileValidationAdapter,
    readWordPressPostOptionalContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [wordpressChannelProfileValidationAdapter],
})

describe('WordPress channel profile', () => {
    it('maps a Postdot headline and body to a publishable post target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot post',
                body: { text: '# Hello WordPress', format: 'markdown' },
                media: [],
            },
            wordpressChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot post',
            content: '# Hello WordPress',
            media: [],
        })
        expect(compiler.compile(wordpressChannelProfile).ok).toBe(true)
    })

    it('preserves WordPress target options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                headline: 'Updated headline',
                body: { text: 'Updated body', format: 'plain_text' },
                media: [],
            },
            wordpressChannelProfile,
            {
                title: 'Old headline',
                content: 'Old body',
                media: [],
                excerpt: 'Concise summary',
                status: 'draft',
                slug: 'hello-wordpress',
            }
        )

        expect(updated).toEqual({
            title: 'Updated headline',
            content: 'Updated body',
            media: [],
            excerpt: 'Concise summary',
            status: 'draft',
            slug: 'hello-wordpress',
        })
    })

    it('requires a title and body because WordPress posts cannot publish without them', () => {
        const compiled = compiler.compile(wordpressChannelProfile)
        if (!compiled.ok) throw new Error('The WordPress profile must compile')

        expect(compiled.value.validate({ content: 'Body', media: [] })).toMatchObject({
            ok: false,
        })
        expect(compiled.value.validate({ title: '  ', content: 'Body', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/title', code: 'wordpress.text_blank' })],
        })
    })

    it('accepts WordPress options and rejects invalid slug, status, or blank fields', () => {
        const compiled = compiler.compile(wordpressChannelProfile)
        if (!compiled.ok) throw new Error('The WordPress profile must compile')

        expect(
            compiled.value.validate({
                title: 'A complete WordPress post',
                content: '# Content',
                media: [],
                excerpt: 'Summary for listings',
                status: 'draft',
                slug: 'hello-wordpress',
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })

        expect(
            compiled.value.validate({
                title: 'Post',
                content: 'Body',
                media: [],
                slug: 'Not A Slug',
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/slug', code: 'wordpress.slug_invalid' })],
        })

        expect(
            compiled.value.validate({
                title: 'Post',
                content: 'Body',
                media: [],
                status: 'scheduled',
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/status', code: 'schema.enum' })],
        })
    })

    it('reads optional post content with type checks', () => {
        expect(
            readWordPressPostOptionalContent({
                status: 'publish',
                excerpt: 'Summary',
                slug: 'hello-wordpress',
            })
        ).toEqual({
            ok: true,
            options: { status: 'publish', excerpt: 'Summary', slug: 'hello-wordpress' },
        })
        expect(readWordPressPostOptionalContent({ slug: 'Bad Slug' })).toEqual({
            ok: false,
            message: 'The WordPress slug is invalid',
        })
        expect(readWordPressPostOptionalContent({ excerpt: 42 })).toEqual({
            ok: false,
            message: 'The WordPress excerpt must be a string',
        })
    })
})
