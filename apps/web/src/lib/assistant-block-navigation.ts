import type { AssistantBlock, SourcePage } from '@postdot/core'

export function assistantProjectPath(
    projectId: string,
    page: string,
    filters: Record<string, string | undefined> = {}
) {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined) search.set(key, value)
    }
    const query = search.toString()
    return `/dashboard/projects/${encodeURIComponent(projectId)}/${page}${query ? `?${query}` : ''}`
}

/** The reading copy of a page, at the passage that was read. */
export const sourcePageHref = (page: SourcePage) =>
    assistantProjectPath(page.projectId, 'bots', {
        source: page.sourceId,
        doc: page.id,
        offset: page.offset?.toString(),
        length: page.length?.toString(),
    })

export function assistantBlockHref(block: AssistantBlock): string | undefined {
    switch (block.kind) {
        case 'post-preview':
            return assistantProjectPath(
                block.projectId,
                `posts/${encodeURIComponent(block.postId)}`,
                {
                    publicationId: block.publicationId,
                }
            )
        case 'publication-list':
            return assistantProjectPath(block.projectId, 'queue', {
                view: 'channels',
                filter: block.state,
                channelId: block.channelId,
            })
        case 'calendar-extract':
            return assistantProjectPath(block.projectId, 'calendar', {
                date: block.date,
                view: block.view,
                states: 'scheduled',
            })
        case 'performance-chart':
            return assistantProjectPath(block.projectId, 'performance', {
                publicationId: block.publicationId,
                provider: block.provider,
                metric: block.metric,
                from: block.from?.toString(),
                to: block.to?.toString(),
            })
        case 'channel-list':
            return assistantProjectPath(block.projectId, 'channels')
        case 'image-design':
            return assistantProjectPath(block.projectId, 'media', { designId: block.designId })
        case 'media-picture':
        case 'media-asset':
        case 'media-generation-job':
            return assistantProjectPath(block.projectId, 'media')
        case 'analytics-overview':
            return assistantProjectPath(block.projectId, 'performance', {
                days: String(block.days),
                deliveryChannel: block.channelId,
            })
        case 'comment':
            return assistantProjectPath(block.projectId, 'inbox')
        case 'notification-inbox':
        case 'bot':
            return undefined
        case 'choices':
        case 'web-sources':
            return undefined
    }
}
