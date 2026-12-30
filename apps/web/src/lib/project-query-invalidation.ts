import type { QueryClient } from '@tanstack/react-query'

import { notificationQueryKeys, projectQueryKeys } from './project-query-keys'

export function projectEventRefreshScope(
    type: string
): 'channels' | 'publications' | 'tags' | 'project' {
    if (type.startsWith('channel.') || type.startsWith('publisher.')) return 'channels'
    if (type.startsWith('project_tag.')) return 'tags'
    if (type.startsWith('post.') || type.startsWith('publication')) return 'publications'
    return 'project'
}

export function projectRefreshKeys(projectId: string, scope: string) {
    const publications = [
        projectQueryKeys.publications(projectId),
        projectQueryKeys.publicationPins(projectId),
        projectQueryKeys.publicationEngagement(projectId),
        [...projectQueryKeys.data(projectId), 'platform-review'],
        projectQueryKeys.duePublications(projectId),
        projectQueryKeys.publicationQueues(projectId),
        projectQueryKeys.deliveryAnalytics(projectId),
        projectQueryKeys.calendarPublications(projectId),
        projectQueryKeys.publicationApprovals(projectId),
        projectQueryKeys.publicationDestinations(projectId),
        projectQueryKeys.trashedPosts(projectId),
        projectQueryKeys.ideas(projectId),
        [...projectQueryKeys.data(projectId), 'post'],
        // The editor pill and the notification panel read the same publication state;
        // a publish or its undo must reach them too, not only after reopening (PUB-03).
        // The inbox is user-scoped, so it is reached through its own key helper.
        projectQueryKeys.publicationEditors(projectId),
        notificationQueryKeys.inbox(projectId),
        notificationQueryKeys.inbox(null),
    ]
    if (scope === 'publications') return publications
    if (scope === 'channels')
        return [
            projectQueryKeys.channels(projectId),
            projectQueryKeys.connections(projectId),
            ...publications,
        ]
    if (scope === 'tags') return [projectQueryKeys.projectTagsCatalog(projectId), ...publications]
    return [
        projectQueryKeys.data(projectId),
        projectQueryKeys.postPolicy(projectId),
        projectQueryKeys.publicationQueues(projectId),
        projectQueryKeys.deliveryAnalytics(projectId),
        projectQueryKeys.calendarPublications(projectId),
        projectQueryKeys.publicationApprovals(projectId),
        projectQueryKeys.publicationDestinations(projectId),
    ]
}

/** Keep inactive features stale until visited; never refetch another project's resources. */
async function refreshResources(queryClient: QueryClient, projectId: string, scope: string) {
    await Promise.all(
        projectRefreshKeys(projectId, scope).map(queryKey =>
            queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
        )
    )
}
/**
 * After a page changed a publication itself: the lists that show it read it again when they are
 * next on screen. The live connection says the same, but a page never waits for it to be right.
 */
export function markPublicationListsStale(queryClient: QueryClient, projectId: string) {
    for (const queryKey of [
        projectQueryKeys.publications(projectId),
        projectQueryKeys.duePublications(projectId),
        projectQueryKeys.publicationQueues(projectId),
        projectQueryKeys.calendarPublications(projectId),
    ])
        void queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
}
export function refreshPublicationResources(queryClient: QueryClient, projectId: string) {
    return refreshResources(queryClient, projectId, 'publications')
}
export function refreshChannelResources(queryClient: QueryClient, projectId: string) {
    return refreshResources(queryClient, projectId, 'channels')
}
