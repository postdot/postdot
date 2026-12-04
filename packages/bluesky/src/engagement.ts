import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

import { engagementAppView, engagementCollection } from './engagement-scope'
import { parseBlueskyPostUri } from './removal'

export { BLUESKY_ENGAGEMENT_SCOPES, hasBlueskyEngagementScope } from './engagement-scope'

export function blueskyEngagement(
    did: string,
    uri: string,
    action: 'like' | 'repost',
    reference?: string | null
) {
    const post = parseBlueskyPostUri(uri)
    if (!post || post.did !== did) return null
    const collection = engagementCollection(action)
    const prefix = `at://${did}/${collection}/`
    const knownRecord = reference?.startsWith(prefix) ? reference.slice(prefix.length) : ''
    const savedKey = /^[a-zA-Z0-9._~-]+$/.test(knownRecord) ? knownRecord : null
    let observation: { cid: string; rkey: string | null } | undefined

    return {
        async read(fetcher: PinFetcher) {
            const response = await fetcher(
                `/xrpc/app.bsky.feed.getPosts?${new URLSearchParams({ uris: uri })}`,
                {
                    headers: { 'atproto-proxy': engagementAppView },
                    redirect: 'manual',
                }
            )
            if (response.status === 429)
                return pinFailure(
                    'rate_limited',
                    'The platform is limiting requests. Try again later'
                )
            if (!response.ok) return undefined
            const data = await readPinResponse(response)
            const item = Array.isArray(data.posts) ? data.posts[0] : undefined
            if (item?.uri !== uri || typeof item.cid !== 'string' || !item.viewer) return undefined
            const record = item.viewer[action]
            const rkey =
                typeof record === 'string' && record.startsWith(prefix)
                    ? record.slice(prefix.length)
                    : null
            if (record !== undefined && (!rkey || !/^[a-zA-Z0-9._~-]+$/.test(rkey)))
                return undefined
            observation = { cid: item.cid, rkey }
            return rkey !== null
        },
        request(active: boolean): PinRequest | ReturnType<typeof pinFailure> {
            if (!observation && (active || !savedKey))
                return pinFailure(
                    'engagement_unreadable',
                    'The Bluesky post could not be read. Try again later'
                )
            const rkey = observation?.rkey ?? savedKey
            if (!active && !rkey)
                return pinFailure(
                    'engagement_unreadable',
                    'The platform has not confirmed the current reaction. Try again shortly'
                )
            const cid = observation?.cid
            let receipt: string | null = null
            return {
                url: `/xrpc/com.atproto.repo.${active ? 'createRecord' : 'deleteRecord'}`,
                method: 'POST',
                body: active
                    ? {
                          repo: did,
                          collection,
                          record: {
                              $type: collection,
                              subject: { uri, cid },
                              createdAt: new Date().toISOString(),
                          },
                      }
                    : { repo: did, collection, rkey },
                reference: () => receipt,
                async observe(response) {
                    const data = await readPinResponse(response)
                    if (!active) return response.ok ? false : undefined
                    if (typeof data.uri !== 'string' || !data.uri.startsWith(prefix)) return
                    receipt = data.uri
                    return true
                },
            }
        },
    }
}
