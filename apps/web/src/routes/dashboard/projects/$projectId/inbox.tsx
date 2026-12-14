import { createFileRoute } from '@tanstack/react-router'

import { InboxPage } from '@/components/inbox-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/inbox')({
    validateSearch: (search: Record<string, unknown>): InboxSearch => {
        const status = search.status === 'unreplied' ? search.status : undefined
        const channelId =
            typeof search.channelId === 'string' && search.channelId.length > 0
                ? search.channelId
                : undefined
        return {
            ...(status === undefined ? {} : { status }),
            ...(channelId === undefined ? {} : { channelId }),
        }
    },
    component: InboxRoute,
})

/** The inbox lists All and Unreplied; `replied` stays an API and CLI filter. */
export interface InboxSearch {
    readonly status?: 'unreplied'
    readonly channelId?: string
}

function InboxRoute() {
    const { channelId, status } = Route.useSearch()
    return <InboxPage initialChannelId={channelId} initialStatus={status} />
}
