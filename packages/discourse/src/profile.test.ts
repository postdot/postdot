import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    discourseChannelProfile,
    discourseChannelProfileValidationAdapter,
    readDiscourseBodyContent,
    readDiscourseTitleContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [discourseChannelProfileValidationAdapter],
})

describe('Discourse channel profile', () => {
    it('maps a Postdot headline and body to a publishable post target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot post',
                body: { text: '# Hello Discourse', format: 'markdown' },
                media: [],
            },
            discourseChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot post',
            content: '# Hello Discourse',
            media: [],
        })
        expect(compiler.compile(discourseChannelProfile).ok).toBe(true)
    })

    it('preserves Discourse target options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                headline: 'Updated headline',
                body: { text: 'Updated body', format: 'plain_text' },
                media: [],
            },
            discourseChannelProfile,
            {
                title: 'Old headline',
                content: 'Old body',
                media: [],
            }
        )

        expect(updated).toEqual({
            title: 'Updated headline',
            content: 'Updated body',
            media: [],
        })
    })

    it('requires a title and body because Discourse posts cannot publish without them', () => {
        const compiled = compiler.compile(discourseChannelProfile)
        if (!compiled.ok) throw new Error('The Discourse profile must compile')

        expect(compiled.value.validate({ content: 'Body', media: [] })).toMatchObject({
            ok: false,
        })
        expect(compiled.value.validate({ title: '  ', content: 'Body', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/title', code: 'discourse.text_blank' })],
        })
        expect(compiled.value.validate({ title: 'Title', content: '  ', media: [] })).toMatchObject(
            {
                ok: false,
                issues: [
                    expect.objectContaining({ path: '/content', code: 'discourse.text_blank' }),
                ],
            }
        )
    })

    it('accepts a complete Discourse post', () => {
        const compiled = compiler.compile(discourseChannelProfile)
        if (!compiled.ok) throw new Error('The Discourse profile must compile')

        expect(
            compiled.value.validate({
                title: 'A complete Discourse post',
                content: '# Content',
                media: [],
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })
    })

    it('reads title and body content with type checks', () => {
        expect(readDiscourseTitleContent({ title: 'Hello' })).toBe('Hello')
        expect(readDiscourseTitleContent({ title: '  ' })).toBeNull()
        expect(readDiscourseTitleContent({ title: 42 })).toBeNull()
        expect(readDiscourseBodyContent({ content: 'Body text' })).toBe('Body text')
        expect(readDiscourseBodyContent({ content: '' })).toBeNull()
        expect(readDiscourseBodyContent({})).toBeNull()
    })
})
