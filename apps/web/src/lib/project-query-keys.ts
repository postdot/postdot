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
    postPendingQuotes: (projectId: string, postId: string) =>
        [...projectQueryKeys.data(projectId), 'post-pending-quotes', postId] as const,
    trashedPosts: (projectId: string) => ['project', projectId, 'trashed-posts'] as const,
    postPolicy: (projectId: string) => ['project', projectId, 'post-policy'] as const,
    publicationApprovals: (projectId: string) =>
        ['project', projectId, 'publication-approval-requests'] as const,
    deliveryAnalytics: (projectId: string) => ['project', projectId, 'delivery-analytics'] as const,
    providerAnalytics: (projectId: string, provider: string) =>
        ['project', projectId, 'provider-analytics', provider] as const,
    publicationEditor: (projectId: string, publicationId: string) =>
        [...projectQueryKeys.publicationEditors(projectId), publicationId] as const,
    publicationEditorInstance: (projectId: string, publicationId: string, instanceId: string) =>
        [...projectQueryKeys.publicationEditor(projectId, publicationId), instanceId] as const,
    notifications: (projectId: string) => ['project', projectId, 'notifications'] as const,
    notificationPreferences: (projectId: string) =>
        ['project', projectId, 'notification-preferences'] as const,
} as const
