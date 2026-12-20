import type { PublicationSummary } from './api'

/** Loads every destination publication belonging to one source post. */
export async function loadPostPublications(
    projectId: string,
    postId: string
): Promise<PublicationSummary[]> {
    // Route loaders reach this helper and loaders run in the application entry, so the
    // authenticated client loads on demand instead of riding in the entry bundle.
    const { api } = await import('./api')
    let page = await api.listPublications(projectId, { postId, limit: 100 })
    const publications: PublicationSummary[] = []
    for (;;) {
        publications.push(...page.publications)
        if (page.nextCursor === null) return publications.sort(compareDestinations)
        page = await api.listPublications(projectId, {
            postId,
            limit: 100,
            cursor: page.nextCursor,
        })
    }
}

/**
 * A post's channels keep one order whatever their state: the queue order moves published and
 * cancelled work last, which made the channel row reshuffle after every action (UX-743).
 */
function compareDestinations(left: PublicationSummary, right: PublicationSummary) {
    return (
        left.createdAt - right.createdAt ||
        left.channelName.localeCompare(right.channelName) ||
        left.id.localeCompare(right.id)
    )
}
