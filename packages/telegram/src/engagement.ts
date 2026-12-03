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

export function telegramRepost(
    chatId: string,
    messageId: number,
    token: string,
    receipt: string | null
) {
    const base = `https://api.telegram.org/bot${token}`
    return {
        async read() {
            // The Bot API has no general message lookup.
            return undefined
        },
        request(active: boolean): PinRequest | boolean {
            if (active === Boolean(receipt)) return active
            let reference: string | null = null
            return {
                url: `${base}/${active ? 'forwardMessage' : 'deleteMessage'}`,
                method: 'POST',
                body: active
                    ? { chat_id: chatId, from_chat_id: chatId, message_id: messageId }
                    : { chat_id: chatId, message_id: Number(receipt) },
                reference: () => reference,
                async observe(response) {
                    const data = await readPinResponse(response)
                    if (data.ok !== true) return undefined
                    if (!active) return data.result === true ? false : undefined
                    const forwarded = data.result as { message_id?: number } | undefined
                    const id = forwarded?.message_id
                    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
                        return undefined
                    reference = String(id)
                    return true
                },
            }
        },
    }
}
