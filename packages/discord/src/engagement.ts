import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

import { DISCORD_API_BASE_URL, DISCORD_API_VERSION } from './contract'

const emoji = '👍'

export function discordEngagement(
    channelId: string,
    messageId: string,
    token: string,
    action: 'like' | 'repost'
) {
    const channel = `${DISCORD_API_BASE_URL}/api/${DISCORD_API_VERSION}/channels/${channelId}`
    const message = `${channel}/messages/${messageId}`
    const headers = { authorization: `Bot ${token}` }
    const get = (fetcher: PinFetcher, url: string) => fetcher(url, { headers, redirect: 'manual' })
    const throttled = () =>
        pinFailure('rate_limited', 'The platform is limiting requests. Try again later')
    let crossposted: boolean | undefined

    async function observeCrosspost(response: Response) {
        const data = await readPinResponse(response)
        return data.id === messageId && typeof data.flags === 'number'
            ? (data.flags & 1) !== 0
            : undefined
    }

    return {
        async eligibility(fetcher: PinFetcher) {
            if (action !== 'repost') return undefined
            const response = await get(fetcher, channel)
            if (response.status === 429) return throttled()
            if (!response.ok)
                return pinFailure('permission_required', 'The bot could not read this channel')
            const data = await readPinResponse(response)
            return data.type === 5
                ? undefined
                : pinFailure(
                      'announcement_required',
                      'Crossposting requires an announcement channel'
                  )
        },
        async read(fetcher: PinFetcher) {
            const response = await get(fetcher, message)
            if (response.status === 429) return throttled()
            if (!response.ok) return undefined
            if (action === 'repost') {
                crossposted = await observeCrosspost(response)
                return crossposted
            }
            const data = await readPinResponse(response)
            if (data.id !== messageId) return undefined
            if (!Array.isArray(data.reactions)) return false
            return data.reactions.some(
                reaction => reaction?.emoji?.name === emoji && reaction.me === true
            )
        },
        request(active: boolean): PinRequest | ReturnType<typeof pinFailure> {
            if (action === 'repost') {
                if (crossposted !== false)
                    return pinFailure(
                        'engagement_unreadable',
                        'The Discord message could not be read'
                    )
                return {
                    url: `${message}/crosspost`,
                    method: 'POST',
                    headers,
                    observe: observeCrosspost,
                }
            }
            return {
                url: `${message}/reactions/${encodeURIComponent(emoji)}/@me`,
                method: active ? 'PUT' : 'DELETE',
                headers,
                observe: response => (response.status === 204 ? active : undefined),
            }
        },
    }
}
