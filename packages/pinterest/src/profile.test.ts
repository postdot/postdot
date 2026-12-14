import { describe, expect, it } from 'bun:test'

import { ChannelProfileCompiler, adaptSourceContentToProfile } from '@postdot/core'

import {
    pinterestChannelProfile,
    pinterestChannelProfileValidationAdapter,
    readPinterestDescriptionContent,
    readPinterestPostOptionalContent,
    readPinterestTitleContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [pinterestChannelProfileValidationAdapter],
})
const media = [{ assetId: 'asset-1' }]

describe('Pinterest channel profile', () => {
    it('maps a headline, body and image to a publishable pin target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot pin',
                body: { text: 'A short description', format: 'plain_text' },
                media: [{ assetId: 'asset-1' }],
            },
            pinterestChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot pin',
            content: 'A short description',
            media,
        })
        expect(compiler.compile(pinterestChannelProfile).ok).toBe(true)
    })

    it('requires a title and at least one image because a pin cannot publish without them', () => {
        const compiled = compiler.compile(pinterestChannelProfile)
        if (!compiled.ok) throw new Error('The Pinterest profile must compile')

        expect(compiled.value.validate({ media })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ title: 'Title', media: [] })).toMatchObject({
            ok: false,
        })
        expect(compiled.value.validate({ title: '  ', media })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/title', code: 'pinterest.text_blank' })],
        })
        expect(compiled.value.validate({ title: 'Title', content: '  ', media })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/content', code: 'pinterest.text_blank' })],
        })
        expect(compiled.value.validate({ title: 'Title', media, alt_text: ' ' })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/alt_text', code: 'pinterest.text_blank' })],
        })
    })

    it('rejects a non-HTTPS destination link', () => {
        const compiled = compiler.compile(pinterestChannelProfile)
        if (!compiled.ok) throw new Error('The Pinterest profile must compile')

        expect(
            compiled.value.validate({ title: 'Title', media, link: 'http://example.com/pin' })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/link', code: 'pinterest.link_invalid' })],
        })
        expect(
            compiled.value.validate({ title: 'Title', media, link: 'https://example.com/pin' })
        ).toMatchObject({ ok: true })
    })

    it('caps a carousel at five images', () => {
        const compiled = compiler.compile(pinterestChannelProfile)
        if (!compiled.ok) throw new Error('The Pinterest profile must compile')
        const six = Array.from({ length: 6 }, (_, index) => ({ assetId: `asset-${index}` }))
        expect(compiled.value.validate({ title: 'Title', media: six })).toMatchObject({
            ok: false,
        })
    })
})

describe('Pinterest content readers', () => {
    it('reads the title and an optional description', () => {
        expect(readPinterestTitleContent({ title: ' Pin title ' })).toBe(' Pin title ')
        expect(readPinterestTitleContent({ title: ' ' })).toBeNull()
        expect(readPinterestTitleContent({})).toBeNull()
        expect(readPinterestDescriptionContent({ content: 'Description' })).toBe('Description')
        expect(readPinterestDescriptionContent({ content: ' ' })).toBeNull()
        expect(readPinterestDescriptionContent({})).toBeNull()
    })

    it('reads valid optional link and alt text and rejects invalid ones', () => {
        expect(
            readPinterestPostOptionalContent({
                link: 'https://example.com/pin',
                alt_text: 'A red chair',
            })
        ).toEqual({
            ok: true,
            options: { link: 'https://example.com/pin', altText: 'A red chair' },
        })
        expect(readPinterestPostOptionalContent({})).toEqual({ ok: true, options: {} })
        expect(readPinterestPostOptionalContent({ link: 'http://example.com' })).toMatchObject({
            ok: false,
        })
        expect(readPinterestPostOptionalContent({ alt_text: 'x'.repeat(501) })).toMatchObject({
            ok: false,
        })
        expect(readPinterestPostOptionalContent({ alt_text: ' ' })).toMatchObject({ ok: false })
    })
})
