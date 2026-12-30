import { describe, expect, it } from 'bun:test'

import { ntfyPersonalChannel } from '@/providers/ntfy/personal-channel'
import { telegramPersonalChannel } from '@/providers/telegram/personal-channel'

import { requiredChannelFieldErrors } from './personal-channel-validation'

/**
 * The empty-setup defect: saving or testing a blank ntfy row left Studio, the server refused it,
 * and the person read "The request could not be completed" with the reason behind a disclosure.
 * A required field is now refused here, in the reader's language, before any request.
 */
describe('personal channel required fields', () => {
    it('names the ntfy topic an empty setup leaves blank', () => {
        expect(
            requiredChannelFieldErrors(
                ntfyPersonalChannel,
                { serverUrl: '', topic: '   ', secret: '' },
                false
            )
        ).toEqual({ topic: 'Enter the ntfy topic.' })
    })

    it('accepts a filled ntfy row, with or without a server', () => {
        expect(
            requiredChannelFieldErrors(
                ntfyPersonalChannel,
                { serverUrl: '', topic: 'alerts', secret: '' },
                false
            )
        ).toEqual({})
        expect(
            requiredChannelFieldErrors(
                ntfyPersonalChannel,
                { serverUrl: 'https://ntfy.sh', topic: 'alerts', secret: 'token' },
                false
            )
        ).toEqual({})
    })

    it('names both Telegram fields when nothing is set up', () => {
        expect(
            requiredChannelFieldErrors(telegramPersonalChannel, { secret: '', chatId: '' }, false)
        ).toEqual({
            secret: 'Enter the Telegram bot token.',
            chatId: 'Enter the chat id.',
        })
    })

    it('counts a stored bot token as filled, so only the chat id is asked for', () => {
        expect(
            requiredChannelFieldErrors(telegramPersonalChannel, { secret: '', chatId: '' }, true)
        ).toEqual({ chatId: 'Enter the chat id.' })
    })
})
