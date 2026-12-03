import { readRemoteEditResponse, type RemoteEditRequest } from '@postdot/core'

import { FACEBOOK_GRAPH_VERSION } from './publisher'

export function facebookEditRequest(postId: string, token: string, text: string): RemoteEditRequest {
    return {
        url: `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/${encodeURIComponent(postId)}`,
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: { message: text },
        confirm: async response => (await readRemoteEditResponse(response)).success === true,
        async rejection(response) {
            const { error } = await readRemoteEditResponse(response)
            if (typeof error !== 'object' || error === null || !('code' in error)) return null
            if (error.code === 190) {
                return { state: 'failed', code: 'authentication_required', message: 'Reconnect the Facebook Page before editing' }
            }
            if (error.code === 10 || error.code === 200) {
                return { state: 'failed', code: 'forbidden', message: 'The Facebook Page connection lacks permission to edit this post' }
            }
            return null
        },
    }
}
