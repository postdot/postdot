import { DomainInvariantError } from '@postdot/core'

import {
    classifyHttpOutcome,
    type PersonalChannelAdapter,
} from '../../modules/notifications/channels/adapter'

/** A refusal that names the Telegram field carrying the mistake, so Studio can put it there. */
function chatIdRefusal(message: string): DomainInvariantError {
    return new DomainInvariantError('invalid_input', message, { field: 'chatId' })
}

export function normalizeTelegramConfiguration(configuration: Readonly<Record<string, string>>): {
    readonly chatId: string
} {
    const chatId = (configuration.chatId ?? '').trim()
    if (chatId.length === 0) throw chatIdRefusal('The Telegram chat id is required')
    if (/\s/.test(chatId) || chatId.length > 64) {
        throw chatIdRefusal('Telegram chat id is invalid')
    }
    return { chatId }
}

export function createTelegramPersonalAlertAdapter(): PersonalChannelAdapter {
    return {
        id: 'telegram',
        secretRequired: true,
        testHint: 'Check the bot token and chat id.',
        validateConfiguration(configuration) {
            return { ...normalizeTelegramConfiguration(configuration) }
        },
        secretScope() {
            return 'https://api.telegram.org'
        },
        async send({ configuration, secret, message, http }) {
            if (secret === null) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The Telegram setup is incomplete',
                }
            }
            const { chatId } = normalizeTelegramConfiguration(configuration)
            const result = await http.postJson({
                url: `https://api.telegram.org/bot${secret}/sendMessage`,
                origin: 'https://api.telegram.org',
                body: JSON.stringify({
                    chat_id: chatId,
                    text: `${message.title}\n${message.body}\n${message.url}`,
                }),
                sensitivePath: true,
            })
            if (result.status !== null && result.status >= 200 && result.status <= 299) {
                let externalId: string | undefined
                try {
                    const parsed = JSON.parse(result.body) as {
                        readonly ok?: unknown
                        readonly result?: { readonly message_id?: unknown }
                    }
                    if (parsed.ok !== true) {
                        return {
                            type: 'permanent_failure',
                            effectOccurred: false,
                            errorMessage:
                                'Telegram refused the message. Check the bot token and chat id.',
                        }
                    }
                    if (typeof parsed.result?.message_id === 'number')
                        externalId = String(parsed.result.message_id)
                } catch {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        errorMessage:
                            'Telegram refused the message. Check the bot token and chat id.',
                    }
                }
                return externalId === undefined
                    ? { type: 'published' }
                    : { type: 'published', externalId }
            }
            return classifyHttpOutcome(result)
        },
    }
}
