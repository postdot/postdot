export const engagementAppView = 'did:web:api.bsky.app#bsky_appview'
const readScope = 'rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview'
export const engagementCollection = (action: 'like' | 'repost') => `app.bsky.feed.${action}`
const writeScope = (action: 'like' | 'repost') =>
    `repo:${engagementCollection(action)}?action=create&action=delete`
export const BLUESKY_ENGAGEMENT_SCOPES = [writeScope('like'), writeScope('repost'), readScope]

export function hasBlueskyEngagementScope(scopes: readonly string[], action: 'like' | 'repost') {
    if (scopes.includes('transition:generic')) return true
    const collection = `repo:${engagementCollection(action)}`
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
                (audience === engagementAppView || audience === '*')
            )
        })
    )
}
