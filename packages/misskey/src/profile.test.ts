import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    misskeyChannelProfile,
    misskeyChannelProfileValidationAdapter,
    readMisskeyNoteOptionalContent,
    readMisskeyTextContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [misskeyChannelProfileValidationAdapter],
})

describe('Misskey channel profile', () => {
    it('maps a Postdot body to a publishable note target', () => {
        const target = adaptSourceContentToProfile(
            {
                body: { text: 'Hello Misskey', format: 'plain_text' },
                media: [],
            },
            misskeyChannelProfile
        )

        expect(target).toEqual({ text: 'Hello Misskey', media: [] })
        expect(compiler.compile(misskeyChannelProfile).ok).toBe(true)
    })

    it('preserves Misskey options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                body: { text: 'Updated note', format: 'plain_text' },
                media: [],
            },
            misskeyChannelProfile,
            {
                text: 'Old note',
                media: [],
                visibility: 'followers',
                cw: 'Spoilers',
                localOnly: true,
            }
        )

        expect(updated).toEqual({
            text: 'Updated note',
            media: [],
            visibility: 'followers',
            cw: 'Spoilers',
            localOnly: true,
        })
    })

    it('requires non-blank note text', () => {
        const compiled = compiler.compile(misskeyChannelProfile)
        if (!compiled.ok) throw new Error('The Misskey profile must compile')

        expect(compiled.value.validate({ media: [] })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ text: '  ', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/text', code: 'misskey.text_blank' })],
        })
    })

    it('accepts Misskey options and rejects invalid visibility and content warnings', () => {
        const compiled = compiler.compile(misskeyChannelProfile)
        if (!compiled.ok) throw new Error('The Misskey profile must compile')

        expect(
            compiled.value.validate({
                text: 'A complete note',
                media: [],
                visibility: 'home',
                cw: 'Spoilers',
                localOnly: true,
            })
        ).toEqual({ ok: true, value: expect.any(Object), issues: [] })

        expect(
            compiled.value.validate({ text: 'Note', media: [], visibility: 'direct' })
        ).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/visibility', code: 'schema.enum' })],
        })

        expect(compiled.value.validate({ text: 'Note', media: [], cw: '   ' })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/cw', code: 'misskey.cw_invalid' })],
        })
    })

    it('reads optional note content with type checks', () => {
        expect(readMisskeyTextContent({ text: 'Hello' })).toBe('Hello')
        expect(readMisskeyTextContent({ text: '  ' })).toBeNull()
        expect(
            readMisskeyNoteOptionalContent({
                visibility: 'followers',
                cw: ' Spoilers ',
                localOnly: true,
            })
        ).toEqual({
            ok: true,
            options: { visibility: 'followers', cw: 'Spoilers', localOnly: true },
        })
        expect(readMisskeyNoteOptionalContent({ visibility: 'direct' })).toEqual({
            ok: false,
            message: 'The Misskey note visibility is invalid',
        })
        expect(readMisskeyNoteOptionalContent({ cw: 42 })).toEqual({
            ok: false,
            message: 'The Misskey content warning must be a string',
        })
        expect(readMisskeyNoteOptionalContent({ localOnly: 'yes' })).toEqual({
            ok: false,
            message: 'The Misskey local only option must be a boolean',
        })
    })
})
