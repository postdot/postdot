import { describe, expect, it } from 'bun:test'

import { DomainInvariantError } from '@postdot/core'

import { normalizeTelegramConfiguration } from '../../../providers/telegram/personal-alert-adapter'
import { normalizeNtfyConfiguration } from './ntfy-adapter'

/**
 * The empty-setup defect reached Studio as "The request could not be completed" over the whole
 * form, with the reason hidden behind a disclosure. A refusal names the field it is about, so the
 * form can put the sentence beside that input and focus it (ADR-103 §1). The rules themselves are
 * unchanged: the server still refuses a setup that cannot work.
 */
function refusal(run: () => unknown): DomainInvariantError {
    try {
        run()
    } catch (error) {
        if (error instanceof DomainInvariantError) return error
        throw error
    }
    throw new Error('expected a refusal')
}

describe('personal channel refusals name their field', () => {
    it('points an empty ntfy topic at the topic input', () => {
        const error = refusal(() => normalizeNtfyConfiguration({ serverUrl: 'https://ntfy.sh' }))
        expect(error.field).toBe('topic')
        expect(error.message).toBe('The ntfy topic is required')
    })

    it('keeps a malformed topic and a malformed server URL apart', () => {
        expect(refusal(() => normalizeNtfyConfiguration({ topic: 'two words' })).field).toBe(
            'topic'
        )
        const url = refusal(() =>
            normalizeNtfyConfiguration({ topic: 'alerts', serverUrl: 'ntfy.sh' })
        )
        expect(url.field).toBe('serverUrl')
    })

    it('points an empty Telegram chat id at the chat id input', () => {
        const error = refusal(() => normalizeTelegramConfiguration({ chatId: '  ' }))
        expect(error.field).toBe('chatId')
        expect(error.message).toBe('The Telegram chat id is required')
    })

    it('accepts a complete setup', () => {
        expect(
            normalizeNtfyConfiguration({ serverUrl: 'https://ntfy.sh', topic: 'alerts' })
        ).toEqual({ serverUrl: 'https://ntfy.sh', topic: 'alerts' })
        expect(normalizeTelegramConfiguration({ chatId: '42' })).toEqual({ chatId: '42' })
    })
})
