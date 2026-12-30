import {
    readRemoteEditResponse,
    type RemoteEditContent,
    type RemoteEditRequest,
} from '@postdot/core'

import { DAILYDEV_API_BASE_URL } from './contract'

export function dailydevEditRequest(
    postId: string,
    token: string,
    content: RemoteEditContent
): RemoteEditRequest {
    const body = {
        ...(content.title === undefined ? {} : { title: content.title }),
        ...(content.text === undefined ? {} : { content: content.text }),
    }
    return {
        url: `${DAILYDEV_API_BASE_URL}/posts/${encodeURIComponent(postId)}`,
        method: 'PATCH',
        headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/json',
        },
        body,
        confirm: async response => {
            const parsed = await readRemoteEditResponse(response)
            const data =
                parsed.data !== null &&
                typeof parsed.data === 'object' &&
                !Array.isArray(parsed.data)
                    ? (parsed.data as Record<string, unknown>)
                    : parsed
            return String(data.id) === postId
        },
    }
}
