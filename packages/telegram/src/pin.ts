import {
    pinPermissionDenied,
    readPinResponse,
    type PinFetcher,
    type PinRequest,
} from '@postdot/core'

function telegramPinPermission() {
    return pinPermissionDenied('Give the Telegram bot permission to pin messages in this chat')
}

export function telegramPin(chatId: string, messageId: number, botId: number, token: string) {
    const base = `https://api.telegram.org/bot${token}`
    const chat = { chat_id: chatId }
    async function read(fetcher: PinFetcher, method: string, body: Record<string, unknown>) {
        const response = await fetcher(`${base}/${method}`, {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
            redirect: 'manual',
        })
        if (!response.ok) return undefined
        const data = await readPinResponse(response)
        return data.ok === true && typeof data.result === 'object' && data.result !== null
            ? (data.result as Record<string, unknown>)
            : undefined
    }
    return {
        async eligibility(fetcher: PinFetcher) {
            const member = await read(fetcher, 'getChatMember', { ...chat, user_id: botId })
            if (!member || member.status === 'creator') return undefined
            if (
                member.status !== 'administrator' ||
                (member.can_pin_messages !== true && member.can_edit_messages !== true)
            )
                return telegramPinPermission()
            return undefined
        },
        async read(fetcher: PinFetcher) {
            const result = await read(fetcher, 'getChat', chat)
            if (!result || String(result.id) !== chatId) return undefined
            const message = result.pinned_message as { message_id?: number } | undefined
            // getChat only exposes the latest pin. A different pin tells us nothing about this one.
            return message ? (message.message_id === messageId ? true : undefined) : false
        },
        request(pinned: boolean): PinRequest {
            return {
                url: `${base}/${pinned ? 'pinChatMessage' : 'unpinChatMessage'}`,
                method: 'POST',
                body: {
                    ...chat,
                    message_id: messageId,
                    ...(pinned ? { disable_notification: true } : {}),
                },
                async observe(response) {
                    const data = await readPinResponse(response)
                    return data.ok === true && data.result === true ? pinned : undefined
                },
                async reject(response) {
                    const { description } = await readPinResponse(response)
                    if (
                        response.status === 403 ||
                        (response.status === 400 &&
                            typeof description === 'string' &&
                            /not enough rights|administrator rights|chat_admin_required|not an administrator/i.test(
                                description
                            ))
                    )
                        return telegramPinPermission()
                    return undefined
                },
            }
        },
    }
}
