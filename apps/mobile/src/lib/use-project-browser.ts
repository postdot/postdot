import { getProjectMembership, readInstallationAccess } from './api'
import { readChatStatus } from './assistant-chat'
import { queryKeys } from './query-cache'
import { useApp } from './state'
import { useCachedQuery } from './use-query'

/** Whether the person can open the browser this project shares: its lab is on, and they edit. */
export function useProjectBrowser(): boolean {
    const { client, connection, projectId } = useApp()
    const signedIn = connection?.credentials.kind === 'cookie' && projectId !== null
    const access = useCachedQuery(signedIn ? queryKeys.access() : null, signal =>
        readInstallationAccess(connection!, signal)
    )
    const lab = access.data?.enabledLabsFeatures.includes('assistant-browser') === true
    const chat = useCachedQuery(lab && signedIn ? queryKeys.chatStatus() : null, () =>
        readChatStatus(connection!)
    )
    const there = chat.data?.browserEnabled === true
    const membership = useCachedQuery(
        there && signedIn ? queryKeys.projectMembership(projectId) : null,
        signal => getProjectMembership(client!, projectId!, signal)
    )
    return there && membership.data != null && membership.data.role !== 'viewer'
}
