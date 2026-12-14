import type { PublicationApprovalRequest } from '@postdot/client'
import { useCallback } from 'react'

import { listApprovalRequests } from '../../lib/api'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

/** Live pending-approvals count behind the approvals tab badge. */
export function useApprovalCount(): number {
    const { client, projectId } = useApp()
    const loadApprovals = useCallback(
        async (signal: AbortSignal): Promise<readonly PublicationApprovalRequest[]> => {
            if (client === null || projectId === null) return []
            return listApprovalRequests(client, projectId, signal)
        },
        [client, projectId]
    )
    const approvals = useCachedQuery(
        projectId === null ? null : queryKeys.approvalRequests(projectId),
        loadApprovals
    )
    return approvals.data?.length ?? 0
}
