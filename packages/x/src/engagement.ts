import { readPinResponse, type PinRequest } from '@postdot/core'

import { X_API_BASE_URL } from './contract'

// X removed likes from every self-serve API tier on 2026-04-20, so only reposts are offered.
export function xRepost(userId: string, postId: string, token: string) {
    const path = `${X_API_BASE_URL}/2/users/${userId}/retweets`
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
                    const value = (data as Record<string, unknown> | undefined)?.retweeted
                    return typeof value === 'boolean' ? value : undefined
                },
            }
        },
    }
}
