import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    micropubChannelProfile,
    micropubChannelProfileValidationAdapter,
    readMicropubBodyContent,
    readMicropubTitleContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [micropubChannelProfileValidationAdapter],
})

describe('Micropub channel profile', () => {
    it('maps a headline and body to a publishable post target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot post',
                body: { text: '# Hello Micropub', format: 'markdown' },
                media: [],
            },
            micropubChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot post',
            content: '# Hello Micropub',
            media: [],
        })
        expect(compiler.compile(micropubChannelProfile).ok).toBe(true)
    })

    it('preserves target options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                headline: 'Updated headline',
                body: { text: 'Updated body', format: 'plain_text' },
                media: [],
            },
            micropubChannelProfile,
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

    it('allows a missing or blank title but requires non-blank content', () => {
        const compiled = compiler.compile(micropubChannelProfile)
        if (!compiled.ok) throw new Error('The Micropub profile must compile')

        expect(compiled.value.validate({ content: 'Body', media: [] })).toMatchObject({
            ok: true,
        })
        expect(compiled.value.validate({ title: '', content: 'Body', media: [] })).toMatchObject({
            ok: true,
        })
        expect(compiled.value.validate({ title: '  ', content: 'Body', media: [] })).toMatchObject({
            ok: true,
        })
        expect(compiled.value.validate({ media: [] })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ title: 'Title', content: '  ', media: [] })).toMatchObject(
            {
                ok: false,
                issues: [
                    expect.objectContaining({ path: '/content', code: 'micropub.text_blank' }),
                ],
            }
        )
    })

    it('accepts a complete Micropub post', () => {
        const compiled = compiler.compile(micropubChannelProfile)
        if (!compiled.ok) throw new Error('The Micropub profile must compile')

        expect(
            compiled.value.validate({
                title: 'A complete Micropub post',
                content: '# Content',
                media: [],
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })
    })

    it('reads title and body content with type checks', () => {
        expect(readMicropubTitleContent({ title: 'Hello' })).toBe('Hello')
        expect(readMicropubTitleContent({ title: '  ' })).toBeNull()
        expect(readMicropubTitleContent({ title: '' })).toBeNull()
        expect(readMicropubTitleContent({ title: 42 })).toBeNull()
        expect(readMicropubTitleContent({})).toBeNull()
        expect(readMicropubBodyContent({ content: 'Body text' })).toBe('Body text')
        expect(readMicropubBodyContent({ content: '' })).toBeNull()
        expect(readMicropubBodyContent({})).toBeNull()
    })
})
