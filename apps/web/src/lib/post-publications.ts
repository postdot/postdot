import { api, type PublicationSummary } from './api'

type PublicationPage = Awaited<ReturnType<typeof api.listPublications>>

/** A source's destinations may be older than the project's first result page. */
export async function loadPostPublications(
    projectId: string,
    postId: string,
    initialPage?: PublicationPage
): Promise<PublicationSummary[]> {
    let page = initialPage ?? (await api.listPublications(projectId, { limit: 100 }))
    const publications: PublicationSummary[] = []
    for (;;) {
        publications.push(...page.publications.filter(item => item.postId === postId))
        if (page.nextCursor === null) return publications.sort(compareDestinations)
        page = await api.listPublications(projectId, { limit: 100, cursor: page.nextCursor })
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
