import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { ChannelManagementPage } from '@/components/channel-management-page'
import { WorkspaceChannelsPage } from '@/components/workspace-channels-page'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import {
    parsePublisherCallbackResult,
    type PublisherCallbackResult,
} from '@/lib/publisher-connection-feedback'
import {
    clearProviderSelection,
    parseProviderSelection,
    readProviderSelection,
    type ProviderSelectionSearch,
} from '@/providers/connection-callbacks'

export const Route = createFileRoute('/dashboard/projects/$projectId/channels')({
    validateSearch: (search: Record<string, unknown>): ChannelsSearch => ({
        scope: search.scope === 'workspace' ? 'workspace' : undefined,
        add: search.add === true || search.add === 'true' ? true : undefined,
        publisher: parsePublisherCallbackResult(search.publisher),
        assistantChannel:
            typeof search.assistantChannel === 'string' ? search.assistantChannel : undefined,
        ...parseProviderSelection(search),
        publisher_channel:
            typeof search.publisher_channel === 'string' && search.publisher_channel.length > 0
                ? search.publisher_channel
                : undefined,
    }),
    component: ChannelsRoute,
})

export interface ChannelsSearch extends ProviderSelectionSearch {
    scope?: 'workspace'
    add?: true
    publisher?: PublisherCallbackResult
    publisher_channel?: string
    assistantChannel?: string
}

function ChannelsRoute() {
    const { selectedWorkspaceId } = useDashboardGlobal()
    const navigate = useNavigate()
    const search = Route.useSearch()
    const { projectId } = Route.useParams()
    // `add` is an entry request from empty states; it opens channel creation once and is not kept in the URL.
    const [startCreating] = useState(search.add === true)
    useEffect(() => {
        if (search.add !== true) return
        void navigate({
            to: '/dashboard/projects/$projectId/channels',
            params: { projectId },
            search: previous => ({ ...previous, add: undefined }),
            replace: true,
        })
    }, [navigate, projectId, search.add])

    async function dismissPublisherFeedback() {
        await navigate({
            to: '/dashboard/projects/$projectId/channels',
            params: { projectId },
            search: previous => ({
                ...previous,
                publisher: undefined,
                ...clearProviderSelection,
                publisher_channel: undefined,
            }),
            replace: true,
        })
    }

    if (search.scope === 'workspace' && selectedWorkspaceId)
        return <WorkspaceChannelsPage projectId={projectId} />
    return (
        <ChannelManagementPage
            startCreating={startCreating}
            onDismissPublisherFeedback={dismissPublisherFeedback}
            providerSelection={readProviderSelection(search, search.publisher_channel)}
            publisherFeedback={
                search.publisher === undefined
                    ? undefined
                    : {
                          channelId: search.publisher_channel,
                          result: search.publisher,
                      }
            }
        />
    )
}
