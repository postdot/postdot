import { useCallback } from 'react'

import { listProjectInboxPage } from '../../lib/api'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

/** Live unreplied count behind the inbox tab badge. */
export function useInboxCount(): number {
    const { client, projectId } = useApp()
    const loadCount = useCallback(
        async (signal: AbortSignal): Promise<number> => {
            if (client === null || projectId === null) return 0
            const page = await listProjectInboxPage(client, projectId, { limit: 1, signal })
            return page.unrepliedCount
        },
        [client, projectId]
    )
    const count = useCachedQuery(
        projectId === null ? null : queryKeys.inboxCount(projectId),
        loadCount
    )
    return count.data ?? 0
}
