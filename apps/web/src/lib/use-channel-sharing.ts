import { useQuery } from '@tanstack/react-query'

import { api, type Channel } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

const sharingKey = (contextId: string, channelId: string, workspace: boolean) =>
    ['channel-sharing', contextId, channelId, workspace ? 'workspace' : 'project'] as const

/**
 * Who uses a channel and which project manages it. Both dialogs that act on
 * that answer read the same query, so opening one after the other costs one
 * request and they never disagree (audit H6).
 */
export function useChannelSharing({
    channel,
    open,
    projectId,
    workspaceId,
}: {
    readonly channel: Pick<Channel, 'id' | 'name'> | null
    readonly open: boolean
    readonly projectId?: string
    readonly workspaceId?: string
}) {
    const channelId = channel?.id ?? ''
    const contextId = workspaceId ?? projectId ?? ''
    const workspace = workspaceId !== undefined
    return useQuery({
        queryKey: sharingKey(contextId, channelId, workspace),
        queryFn: async () => {
            if (workspaceId !== undefined) {
                const data = await api.listWorkspaceChannels(workspaceId, true)
                const found = data.channels.find(candidate => candidate.id === channelId)
                if (!found) throw new Error(m.channels_unavailable())
                return { channel: found, usages: found.usages }
            }
            return api.getChannelSharing(projectId!, channelId)
        },
        enabled: open && channel !== null,
    })
}
