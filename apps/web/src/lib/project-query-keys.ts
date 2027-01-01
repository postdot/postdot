export const projectQueryKeys = {
    data: (projectId: string) => ['project', projectId, 'data'] as const,
    channels: (projectId: string) => [...projectQueryKeys.data(projectId), 'channels'] as const,
    connections: (projectId: string) =>
        [...projectQueryKeys.data(projectId), 'connections'] as const,
    membership: (projectId: string) => [...projectQueryKeys.data(projectId), 'membership'] as const,
    duePublications: (projectId: string) => [...projectQueryKeys.data(projectId), 'due'] as const,
    publications: (projectId: string) =>
        [...projectQueryKeys.data(projectId), 'publications'] as const,
    calendarPublications: (projectId: string) =>
        ['project', projectId, 'calendar-publications'] as const,
    publicationQueues: (projectId: string) => ['project', projectId, 'publication-queues'] as const,
    publicationDestinations: (projectId: string) =>
        ['project', projectId, 'publication-destinations'] as const,
    publicationEngagement: (projectId: string) =>
        [...projectQueryKeys.data(projectId), 'publication-engagement'] as const,
    publicationPins: (projectId: string) =>
        [...projectQueryKeys.data(projectId), 'publication-pin'] as const,
    publicationEditors: (projectId: string) =>
        ['project', projectId, 'publication-editor'] as const,
    projectTagsCatalog: (projectId: string) =>
        [...projectQueryKeys.data(projectId), 'project-tags', 'catalog'] as const,
    campaigns: (projectId: string) => [...projectQueryKeys.data(projectId), 'campaigns'] as const,
    ideas: (projectId: string) => [...projectQueryKeys.data(projectId), 'ideas'] as const,
    sources: (projectId: string) => [...projectQueryKeys.data(projectId), 'sources'] as const,
    services: (projectId: string) => [...projectQueryKeys.data(projectId), 'services'] as const,
    methods: (projectId: string) => [...projectQueryKeys.data(projectId), 'methods'] as const,
    feeds: (projectId: string) => [...projectQueryKeys.data(projectId), 'feeds'] as const,
    postPendingQuotes: (projectId: string, postId: string) =>
        [...projectQueryKeys.data(projectId), 'post-pending-quotes', postId] as const,
    trashedPosts: (projectId: string) => ['project', projectId, 'trashed-posts'] as const,
    postPolicy: (projectId: string) => ['project', projectId, 'post-policy'] as const,
    publicationApprovals: (projectId: string) =>
        ['project', projectId, 'publication-approval-requests'] as const,
    publicationReviewLinks: (projectId: string, publicationId: string) =>
        ['project', projectId, 'publication-review-links', publicationId] as const,
    deliveryAnalytics: (projectId: string) => ['project', projectId, 'delivery-analytics'] as const,
    providerAnalytics: (projectId: string, provider: string) =>
        ['project', projectId, 'provider-analytics', provider] as const,
    publicationEditor: (projectId: string, publicationId: string) =>
        [...projectQueryKeys.publicationEditors(projectId), publicationId] as const,
    publicationEditorInstance: (projectId: string, publicationId: string, instanceId: string) =>
        [...projectQueryKeys.publicationEditor(projectId, publicationId), instanceId] as const,
    /**
     * The post page's own read of every channel version. A confirmation changes a version, so
     * the page writes its acknowledged state back here: reopening the post reads the version
     * as it is now, never as it was when the page first loaded (QA N4).
     */
    postEditor: (projectId: string, postId: string) =>
        [...projectQueryKeys.publicationEditors(projectId), 'post', postId] as const,
    notifications: (projectId: string) => ['project', projectId, 'notifications'] as const,
    notificationPreferences: (projectId: string) =>
        ['project', projectId, 'notification-preferences'] as const,
} as const

/**
 * One key per notification dataset. The inbox is user-scoped rather than project-scoped
 * (`/api/notifications` answers for a person), so it lives outside the project key root and
 * needs its own namespace. Every reader and every invalidation goes through these helpers:
 * three spellings of the same query (`['notifications']`, `['notifications', projectId]` and
 * `['project', projectId, 'notifications']`) previously made one dataset fetch several times
 * per page load, because invalidating one spelling missed the others.
 */
export const notificationQueryKeys = {
    /** The person's inbox, optionally narrowed to one project. */
    inbox: (projectId: string | null) => ['notifications', projectId ?? 'all'] as const,
    /** Prefix for every inbox variant; invalidates all of them at once. */
    inboxAll: () => ['notifications'] as const,
} as const
