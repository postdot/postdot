import { readPinResponse, type PinRequest } from '@postdot/core'

export function telegramReaction(chatId: string, messageId: number, token: string) {
    return {
        async read() {
            return undefined
        },
        request(active: boolean): PinRequest {
            return {
                url: `https://api.telegram.org/bot${token}/setMessageReaction`,
                method: 'POST',
                body: {
                    chat_id: chatId,
                    message_id: messageId,
                    reaction: active ? [{ type: 'emoji', emoji: '👍' }] : [],
                },
                async observe(response) {
                    const data = await readPinResponse(response)
                    return data.ok === true && data.result === true ? active : undefined
                },
            }
        },
    }
}
