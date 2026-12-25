import { getProjectMembership } from '../../lib/api'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

/** The role of the person in the project, or null while it is not known. */
export function useProjectRole() {
    const { client, projectId } = useApp()
    const membership = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectMembership(projectId),
        signal => getProjectMembership(client!, projectId!, signal)
    )
    return membership.data?.role ?? null
}
