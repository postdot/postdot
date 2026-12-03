import { readPinResponse, type PinRequest } from '@postdot/core'

import { X_API_BASE_URL } from './contract'

export function xEngagement(
    userId: string,
    postId: string,
    token: string,
    action: 'like' | 'repost'
) {
    const path = `${X_API_BASE_URL}/2/users/${userId}/${action === 'like' ? 'likes' : 'retweets'}`
    const field = action === 'like' ? 'liked' : 'retweeted'
    return {
        // X reads and writes are metered. Only the explicit operation sends a request.
        async read() {
            return undefined
        },
        request(active: boolean): PinRequest {
            return {
                url: active ? path : `${path}/${postId}`,
                method: active ? 'POST' : 'DELETE',
                headers: { authorization: `Bearer ${token}` },
                body: active ? { tweet_id: postId } : undefined,
                async observe(response) {
                    const { data } = await readPinResponse(response)
                    const value = (data as Record<string, unknown> | undefined)?.[field]
                    return typeof value === 'boolean' ? value : undefined
                },
            }
        },
    }
}
