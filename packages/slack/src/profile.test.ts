import { describe, expect, it } from 'bun:test'

import {
    ChannelProfileCompiler,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
} from '@postdot/core'

import {
    readSlackMessageOptionalContent,
    readSlackTextContent,
    slackChannelProfile,
    slackChannelProfileValidationAdapter,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [slackChannelProfileValidationAdapter],
})

describe('Slack channel profile', () => {
    it('maps a Postdot body to a publishable message target', () => {
        const target = adaptSourceContentToProfile(
            {
                body: { text: 'Hello Slack', format: 'plain_text' },
                media: [],
            },
            slackChannelProfile
        )

        expect(target).toEqual({ text: 'Hello Slack', media: [] })
        expect(compiler.compile(slackChannelProfile).ok).toBe(true)
    })

    it('preserves Slack options when applying updated source content', () => {
        const updated = applySourceContentToTarget(
            {
                body: { text: 'Updated message', format: 'plain_text' },
                media: [],
            },
            slackChannelProfile,
            {
                text: 'Old message',
                media: [],
                unfurlLinks: false,
            }
        )

        expect(updated).toEqual({
            text: 'Updated message',
            media: [],
            unfurlLinks: false,
        })
    })

    it('requires non-blank message text', () => {
        const compiled = compiler.compile(slackChannelProfile)
        if (!compiled.ok) throw new Error('The Slack profile must compile')

        expect(compiled.value.validate({ media: [] })).toMatchObject({ ok: false })
        expect(compiled.value.validate({ text: '  ', media: [] })).toMatchObject({
            ok: false,
            issues: [expect.objectContaining({ path: '/text', code: 'slack.text_blank' })],
        })
    })

    it('reads optional message content with type checks', () => {
        expect(readSlackTextContent({ text: 'Hello' })).toBe('Hello')
        expect(readSlackTextContent({ text: '  ' })).toBeNull()
        expect(readSlackMessageOptionalContent({ unfurlLinks: false })).toEqual({
            ok: true,
            options: { unfurlLinks: false },
        })
        expect(readSlackMessageOptionalContent({})).toEqual({ ok: true, options: {} })
        expect(readSlackMessageOptionalContent({ unfurlLinks: 'yes' })).toEqual({
            ok: false,
            message: 'The Slack unfurl links option must be a boolean',
        })
    })
})
