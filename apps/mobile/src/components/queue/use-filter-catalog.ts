import { useMemo } from 'react'

import { listChannels, listProjectMembers, listProjectTags } from '../../lib/api'
import { readCampaigns } from '../../lib/marketing'
import { queryKeys } from '../../lib/query-cache'
import type { QueueFilterCatalog } from '../../lib/queue-filters'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

const named = ({ id, name }: { readonly id: string; readonly name: string }) => ({ id, name })

/** What the plan of a project can be narrowed by, for the calendar and the list. */
export function useFilterCatalog(): QueueFilterCatalog {
    const { client, projectId } = useApp()
    const known = client !== null && projectId !== null
    const channels = useCachedQuery(known ? queryKeys.channels(projectId) : null, signal =>
        listChannels(client!, projectId!, signal)
    ).data
    const tags = useCachedQuery(known ? queryKeys.projectTags(projectId) : null, signal =>
        listProjectTags(client!, projectId!, signal)
    ).data
    const campaigns = useCachedQuery(known ? queryKeys.campaigns(projectId) : null, () =>
        readCampaigns(client!, projectId!)
    ).data
    const members = useCachedQuery(known ? queryKeys.projectMembers(projectId) : null, signal =>
        listProjectMembers(client!, projectId!, signal)
    ).data
    return useMemo(
        () => ({
            channels: (channels ?? []).map(named),
            tags: (tags ?? []).map(named),
            campaigns: campaigns?.map(named) ?? null,
            teamProject: (members?.length ?? 0) > 1,
        }),
        [channels, tags, campaigns, members]
    )
}
