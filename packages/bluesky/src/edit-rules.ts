/** Bluesky accepts one edit of a post, within five minutes of showing it. */
export const BLUESKY_EDIT_WINDOW_MS = 5 * 60_000
export const BLUESKY_EDIT_SCOPE = 'repo:app.bsky.feed.post?action=update' as const
export const BLUESKY_RECONNECT_FOR_EDIT_MESSAGE =
    'Reconnect the Bluesky account to allow editing its posts'

export function hasBlueskyEditScope(scopes: readonly string[]): boolean {
    return hasBlueskyUpdateScope(scopes, 'app.bsky.feed.post')
}

/** Whether these permissions let the application change records of this kind. */
export function hasBlueskyUpdateScope(scopes: readonly string[], collection: string): boolean {
    return scopes.some(scope => {
        if (scope === `repo:${collection}` || scope === 'repo:*' || scope === 'transition:generic')
            return true
        const [resource, query] = scope.split('?')
        return (
            (resource === `repo:${collection}` || resource === 'repo:*') &&
            new URLSearchParams(query).getAll('action').includes('update')
        )
    })
}
