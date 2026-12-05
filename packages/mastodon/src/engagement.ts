import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

export function mastodonEngagement(
    origin: string,
    id: string,
    token: string,
    action: 'like' | 'repost'
) {
    const url = new URL(`/api/v1/statuses/${id}`, origin).href
    const headers = { authorization: `Bearer ${token}` }
    const verb = action === 'like' ? 'favourite' : 'reblog'
    const field = action === 'like' ? 'favourited' : 'reblogged'

    async function observe(response: Response) {
        const status = await readPinResponse(response)
        const original = status.id === id ? status : status.reblog
        if (
            typeof original !== 'object' ||
            original === null ||
            !('id' in original) ||
            original.id !== id
        )
            return
        const value = (original as Record<string, unknown>)[field]
        return typeof value === 'boolean' ? value : undefined
    }

    function restrictedRepost() {
        return pinFailure(
            'repost_visibility_restricted',
            'Only public or unlisted posts can be reposted'
        )
    }

    return {
        async read(fetcher: PinFetcher) {
            const response = await fetcher(url, { headers, redirect: 'manual' })
            if (response.status === 429)
                return pinFailure(
                    'rate_limited',
                    'The platform is limiting requests. Try again later'
                )
            return response.ok ? observe(response) : undefined
        },
        request(active: boolean, fetcher?: PinFetcher): PinRequest {
            return {
                url: `${url}/${active ? verb : `un${verb}`}`,
                method: 'POST',
                headers,
                observe,
                async reject(response) {
                    if (
                        !fetcher ||
                        action !== 'repost' ||
                        !active ||
                        ![403, 422].includes(response.status)
                    )
                        return
                    const post = await readPinResponse(
                        await fetcher(url, { headers, redirect: 'manual' }).catch(
                            () => new Response(null, { status: 503 })
                        )
                    )
                    if (post.visibility === 'private' || post.visibility === 'direct')
                        return restrictedRepost()
                },
            }
        },
    }
}
