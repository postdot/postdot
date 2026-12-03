import { readRemoteEditResponse, type RemoteEditRequest } from '@postdot/core'

export function telegramEditRequest(
    chatId: string,
    messageId: number,
    token: string,
    text: string,
    caption: boolean
): RemoteEditRequest {
    return {
        url: `https://api.telegram.org/bot${token}/${caption ? 'editMessageCaption' : 'editMessageText'}`,
        method: 'POST',
        headers: {},
        body: { chat_id: chatId, message_id: messageId, [caption ? 'caption' : 'text']: text },
        async confirm(response) {
            const body = await readRemoteEditResponse(response)
            const result = body.result
            return (
                body.ok === true &&
                typeof result === 'object' &&
                result !== null &&
                'message_id' in result &&
                result.message_id === messageId
            )
        },
        async rejection(response) {
            const { description } = await readRemoteEditResponse(response)
            if (response.status !== 400 || typeof description !== 'string') return null
            if (description.includes('message is not modified')) return { state: 'updated' }
            if (description.includes("message can't be edited")) {
                return {
                    state: 'failed',
                    code: 'edit_not_allowed',
                    message: 'Telegram no longer lets this bot edit the message',
                }
            }
            return null
        },
    }
}
