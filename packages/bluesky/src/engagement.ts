import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

import { parseBlueskyPostUri } from './removal'

const appView = 'did:web:api.bsky.app#bsky_appview'
const readScope = 'rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview'
const collectionFor = (action: 'like' | 'repost') => `app.bsky.feed.${action}`
const writeScope = (action: 'like' | 'repost') =>
    `repo:${collectionFor(action)}?action=create&action=delete`
export const BLUESKY_ENGAGEMENT_SCOPES = [writeScope('like'), writeScope('repost'), readScope]

export function hasBlueskyEngagementScope(scopes: readonly string[], action: 'like' | 'repost') {
    if (scopes.includes('transition:generic')) return true
    const collection = `repo:${collectionFor(action)}`
    return (
        ['create', 'delete'].every(verb =>
            scopes.some(scope => {
                const [resource, query] = scope.split('?')
                return (
                    (resource === collection || resource === 'repo:*') &&
                    (!query || new URLSearchParams(query).getAll('action').includes(verb))
                )
            })
        ) &&
        scopes.some(scope => {
            const [resource, query] = scope.split('?')
            const audience = new URLSearchParams(query).get('aud')
            return (
                resource === 'rpc:app.bsky.feed.getPosts' &&
                (audience === appView || audience === '*')
            )
        })
    )
}

export function blueskyEngagement(did: string, uri: string, action: 'like' | 'repost') {
    const post = parseBlueskyPostUri(uri)
    if (!post || post.did !== did) return null
    const collection = collectionFor(action)
    const prefix = `at://${did}/${collection}/`
    let observation: { cid: string; rkey: string | null } | undefined

    return {
        async read(fetcher: PinFetcher) {
            const response = await fetcher(
                `/xrpc/app.bsky.feed.getPosts?${new URLSearchParams({ uris: uri })}`,
                {
                    headers: { 'atproto-proxy': appView },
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
            if (!observation)
                return pinFailure(
                    'engagement_unreadable',
                    'The Bluesky post could not be read. Try again later'
                )
            const { cid, rkey } = observation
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
                async observe(response) {
                    const data = await readPinResponse(response)
                    if (!active) return response.ok ? false : undefined
                    return typeof data.uri === 'string' && data.uri.startsWith(prefix)
                        ? true
                        : undefined
                },
            }
        },
    }
}
