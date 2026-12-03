import { readRemoteEditResponse, type RemoteEditRequest } from '@postdot/core'

export function mastodonEditRequest(
    origin: string,
    id: string,
    token: string,
    text: string
): RemoteEditRequest {
    return {
        url: `${origin}/api/v1/statuses/${id}`,
        method: 'PUT',
        headers: { authorization: `Bearer ${token}` },
        // Omitted fields preserve visibility, media, content warning, and the current poll.
        body: { status: text },
        confirm: async response => (await readRemoteEditResponse(response)).id === id,
    }
}
