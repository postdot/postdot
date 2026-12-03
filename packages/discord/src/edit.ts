import { readRemoteEditResponse, type RemoteEditRequest } from '@postdot/core'

import { DISCORD_API_BASE_URL, DISCORD_API_VERSION } from './contract'

export function discordEditRequest(
    channelId: string,
    messageId: string,
    token: string,
    text: string
): RemoteEditRequest {
    return {
        url: `${DISCORD_API_BASE_URL}/api/${DISCORD_API_VERSION}/channels/${channelId}/messages/${messageId}`,
        method: 'PATCH',
        headers: { authorization: `Bot ${token}` },
        body: { content: text, allowed_mentions: { parse: [] } },
        confirm: async response => (await readRemoteEditResponse(response)).id === messageId,
    }
}
