import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    matrixChannelProfile,
    matrixChannelProfileValidationAdapter,
    readMatrixTextContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [matrixChannelProfileValidationAdapter],
})

describe('Matrix channel profile', () => {
    it('maps a Postdot body to a publishable message target', () => {
        const target = adaptSourceContentToProfile(
            {
                body: { text: 'Hello Matrix', format: 'plain_text' },
                media: [],
            },
            matrixChannelProfile
        )

        expect(target).toEqual({ text: 'Hello Matrix', media: [] })
        expect(compiler.compile(matrixChannelProfile).ok).toBe(true)
    })

    it('preserves the message shape when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                body: { text: 'Updated message', format: 'plain_text' },
                media: [],
            },
            matrixChannelProfile,
            {
                text: 'Old message',
                media: [],
            }
        )

        expect(updated).toEqual({
            text: 'Updated message',
            media: [],
        })
    })

    it('requires non-blank message text', () => {
        const compiled = compiler.compile(matrixChannelProfile)
        if (!compiled.ok) throw new Error('The Matrix profile must compile')

        expect(compiled.value.validate({ media: [] })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ text: '  ', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/text', code: 'matrix.text_blank' })],
        })
    })

    it('reads optional message content with type checks', () => {
        expect(readMatrixTextContent({ text: 'Hello' })).toBe('Hello')
        expect(readMatrixTextContent({ text: '  ' })).toBeNull()
        expect(readMatrixTextContent({})).toBeNull()
    })
})
