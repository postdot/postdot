import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    pixelfedChannelProfile,
    pixelfedChannelProfileValidationAdapter,
    readPixelfedStatusOptionalContent,
    readPixelfedTextContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [pixelfedChannelProfileValidationAdapter],
})

const assetId = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'

describe('Pixelfed channel profile', () => {
    it('maps a Postdot body to a publishable photo target', () => {
        const target = adaptSourceContentToProfile(
            {
                body: { text: 'Hello Pixelfed', format: 'plain_text' },
                media: [{ assetId, accessibilityText: 'A calm lake at dawn' }],
            },
            pixelfedChannelProfile
        )

        expect(target).toEqual({
            text: 'Hello Pixelfed',
            media: [{ assetId, accessibilityText: 'A calm lake at dawn' }],
        })
        expect(compiler.compile(pixelfedChannelProfile).ok).toBe(true)
    })

    it('preserves Pixelfed options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                body: { text: 'Updated caption', format: 'plain_text' },
                media: [{ assetId }],
            },
            pixelfedChannelProfile,
            {
                text: 'Old caption',
                media: [{ assetId }],
                visibility: 'unlisted',
                sensitive: true,
                spoilerText: 'Spoilers',
            }
        )

        expect(updated).toEqual({
            text: 'Updated caption',
            media: [{ assetId }],
            visibility: 'unlisted',
            sensitive: true,
            spoilerText: 'Spoilers',
        })
    })

    it('requires a caption and at least one media item', () => {
        const compiled = compiler.compile(pixelfedChannelProfile)
        if (!compiled.ok) throw new Error('The Pixelfed profile must compile')

        expect(compiled.value.validate({ media: [{ assetId }] })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ text: 'A caption', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/media', code: 'schema.minItems' })],
        })
        expect(compiled.value.validate({ text: '   ', media: [{ assetId }] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/text', code: 'pixelfed.text_blank' })],
        })
        expect(
            compiled.value.validate({
                text: 'A caption',
                media: [{ assetId, accessibilityText: '   ' }],
            })
        ).toMatchObject({
            ok: false,
            issues: [
                expect.objectContaining({
                    path: '/media/0/accessibilityText',
                    code: 'pixelfed.accessibility_text_blank',
                }),
            ],
        })
    })

    it('accepts Pixelfed options and rejects an invalid visibility or content warning', () => {
        const compiled = compiler.compile(pixelfedChannelProfile)
        if (!compiled.ok) throw new Error('The Pixelfed profile must compile')

        expect(
            compiled.value.validate({
                text: 'A complete post',
                media: [{ assetId }],
                visibility: 'private',
                sensitive: true,
                spoilerText: 'Spoilers',
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })

        expect(
            compiled.value.validate({
                text: 'A post',
                media: [{ assetId }],
                visibility: 'direct',
            })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/visibility', code: 'schema.enum' })],
        })

        expect(
            compiled.value.validate({
                text: 'A post',
                media: [{ assetId }],
                spoilerText: '   ',
            })
        ).toMatchObject({
            ok: false,
            issues: [
                expect.objectContaining({
                    path: '/spoilerText',
                    code: 'pixelfed.spoiler_text_invalid',
                }),
            ],
        })

        expect(
            compiled.value.validate({
                text: 'A post',
                media: [{ assetId }],
                sensitive: 'yes',
            })
        ).toMatchObject({ ok: false })
    })

    it('caps a Pixelfed post at ten media items', () => {
        const compiled = compiler.compile(pixelfedChannelProfile)
        if (!compiled.ok) throw new Error('The Pixelfed profile must compile')

        const media = Array.from({ length: 10 }, () => ({ assetId }))
        expect(compiled.value.validate({ text: 'A post', media }).ok).toBe(true)
        expect(
            compiled.value.validate({ text: 'A post', media: [...media, { assetId }] })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/media', code: 'schema.maxItems' })],
        })
    })

    it('reads optional status content with type checks', () => {
        expect(readPixelfedTextContent({ text: 'Hello' })).toBe('Hello')
        expect(readPixelfedTextContent({ text: '  ' })).toBeNull()
        expect(
            readPixelfedStatusOptionalContent({
                visibility: 'unlisted',
                sensitive: true,
                spoilerText: ' Spoilers ',
            })
        ).toEqual({
            ok: true,
            options: { visibility: 'unlisted', sensitive: true, spoilerText: 'Spoilers' },
        })
        expect(readPixelfedStatusOptionalContent({ visibility: 'direct' })).toEqual({
            ok: false,
            message: 'The Pixelfed post visibility is invalid',
        })
        expect(readPixelfedStatusOptionalContent({ sensitive: 'yes' })).toEqual({
            ok: false,
            message: 'The Pixelfed sensitive option must be a boolean',
        })
        expect(readPixelfedStatusOptionalContent({ spoilerText: 42 })).toEqual({
            ok: false,
            message: 'The Pixelfed content warning must be a string',
        })
        expect(readPixelfedStatusOptionalContent({ spoilerText: '  ' })).toEqual({
            ok: false,
            message: 'The Pixelfed content warning is invalid',
        })
    })
})
