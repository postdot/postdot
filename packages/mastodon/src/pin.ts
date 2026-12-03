import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

export const MASTODON_PIN_SCOPE = 'write:accounts'

export function hasMastodonPinScope(scopes: readonly string[]) {
    return scopes.includes(MASTODON_PIN_SCOPE) || scopes.includes('write')
}

export function mastodonPin(origin: string, statusId: string, token: string) {
    const url = new URL(`/api/v1/statuses/${statusId}`, origin).href
    // Mastodon localizes errors; English keeps the pin limit recognizable on every instance.
    const headers = { authorization: `Bearer ${token}`, 'accept-language': 'en' }

    async function observe(response: Response) {
        const status = await readPinResponse(response)
        return status.id === statusId && typeof status.pinned === 'boolean'
            ? status.pinned
            : undefined
    }

    return {
        async read(fetcher: PinFetcher) {
            const response = await fetcher(url, { headers, redirect: 'manual' })
            return response.ok ? observe(response) : undefined
        },
        request(pinned: boolean): PinRequest {
            return {
                url: `${url}/${pinned ? 'pin' : 'unpin'}`,
                method: 'POST',
                headers,
                observe,
                async reject(response) {
                    if (response.status !== 422) return undefined
                    const { error } = await readPinResponse(response)
                    if (typeof error === 'string' && /maximum number of posts/i.test(error))
                        return pinFailure(
                            'pin_limit',
                            'Unpin a post on Mastodon before pinning another'
                        )
                    return undefined
                },
            }
        },
    }
}
