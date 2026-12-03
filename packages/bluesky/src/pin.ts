import { pinFailure, readPinResponse, type PinFetcher, type PinRequest } from '@postdot/core'

import { parseBlueskyPostUri } from './removal'

const profile = 'app.bsky.actor.profile'
export const BLUESKY_PIN_SCOPE = `repo:${profile}?action=update`

export function hasBlueskyPinScope(scopes: readonly string[]) {
    return scopes.some(scope => {
        if (scope === `repo:${profile}` || scope === 'repo:*' || scope === 'transition:generic')
            return true
        const [resource, query] = scope.split('?')
        return (
            (resource === `repo:${profile}` || resource === 'repo:*') &&
            new URLSearchParams(query).getAll('action').includes('update')
        )
    })
}

export function blueskyPin(did: string, postUri: string) {
    const post = parseBlueskyPostUri(postUri)
    if (!post || post.did !== did) return null
    const profileUri = `at://${did}/${profile}/self`
    const record = { repo: did, collection: profile, rkey: 'self' }

    async function readRecord(collection: string, rkey: string, fetcher: PinFetcher) {
        const query = new URLSearchParams({ repo: did, collection, rkey })
        return fetcher(`/xrpc/com.atproto.repo.getRecord?${query}`, { redirect: 'manual' })
    }

    // A missing profile record is a known state: nothing is pinned, and pinning needs a profile.
    async function readProfile(fetcher: PinFetcher) {
        const response = await readRecord(profile, 'self', fetcher)
        const data = await readPinResponse(response)
        if (response.status === 400 && data.error === 'RecordNotFound') return null
        if (
            !response.ok ||
            data.uri !== profileUri ||
            typeof data.cid !== 'string' ||
            !data.cid ||
            !data.value ||
            typeof data.value !== 'object' ||
            Array.isArray(data.value)
        )
            return undefined
        return { cid: data.cid, value: data.value as Record<string, unknown> }
    }

    function pinnedUri(value: Record<string, unknown>) {
        const pin = value.pinnedPost
        return typeof pin === 'object' &&
            pin !== null &&
            'uri' in pin &&
            typeof pin.uri === 'string'
            ? pin.uri
            : undefined
    }

    return {
        async read(fetcher: PinFetcher) {
            const current = await readProfile(fetcher)
            if (current === null) return false
            return current ? pinnedUri(current.value) === postUri : undefined
        },
        async request(
            pinned: boolean,
            fetcher: PinFetcher
        ): Promise<PinRequest | boolean | ReturnType<typeof pinFailure>> {
            const current = await readProfile(fetcher)
            if (current === null) {
                if (!pinned) return false
                return pinFailure(
                    'profile_unavailable',
                    'Set up your Bluesky profile before pinning a post'
                )
            }
            if (!current)
                return pinFailure(
                    'profile_unreadable',
                    'The Bluesky profile could not be read. Try again later'
                )
            const wasPinned = pinnedUri(current.value) === postUri
            if (wasPinned === pinned) return wasPinned

            const value = { ...current.value }
            if (pinned) {
                const response = await readRecord('app.bsky.feed.post', post.rkey, fetcher)
                const data = await readPinResponse(response)
                if (
                    !response.ok ||
                    data.uri !== postUri ||
                    typeof data.cid !== 'string' ||
                    !data.cid
                )
                    return pinFailure('remote_post_not_found', 'The Bluesky post could not be read')
                value.pinnedPost = { uri: postUri, cid: data.cid }
            } else {
                delete value.pinnedPost
            }
            return {
                url: '/xrpc/com.atproto.repo.putRecord',
                method: 'POST',
                body: { ...record, record: value, swapRecord: current.cid },
                async observe(response) {
                    const data = await readPinResponse(response)
                    return data.uri === profileUri && typeof data.cid === 'string' && data.cid
                        ? pinned
                        : undefined
                },
                async reject(response) {
                    const data = await readPinResponse(response)
                    return data.error === 'InvalidSwap'
                        ? pinFailure(
                              'profile_changed',
                              'The Bluesky profile changed. Refresh and try again'
                          )
                        : undefined
                },
            }
        },
    }
}
