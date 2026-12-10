import type { AccessStore, ResourceLifecycleStore } from '@postdot/db'
import { filterSequential } from '@postdot/db'

import type { ManualStore } from './types'

export type VisibleProject = Awaited<ReturnType<ManualStore['listProjects']>>[number]

/**
 * The projects a user may see, exactly as the project list computes them:
 * actor projects plus every project in a workspace the user manages, narrowed
 * by an API key's project scope, filtered by lifecycle state, and finally
 * confirmed against project access or workspace management rights. Aggregate
 * surfaces reuse this so they can never widen what the list already shows.
 */
export async function listVisibleProjects({
    access,
    apiKeyProjectIds,
    includeArchived = false,
    lifecycle,
    manualStore,
    userId,
}: {
    readonly access: AccessStore
    readonly apiKeyProjectIds: readonly string[] | null | undefined
    readonly includeArchived?: boolean
    readonly lifecycle: ResourceLifecycleStore
    readonly manualStore: ManualStore
    readonly userId: string
}): Promise<VisibleProject[]> {
    const isAllowedByApiKeyScope = (projectId: string) =>
        apiKeyProjectIds === undefined ||
        apiKeyProjectIds === null ||
        apiKeyProjectIds.includes(projectId)
    const actorProjects = (await manualStore.listProjects(userId)).filter(project =>
        isAllowedByApiKeyScope(project.id)
    )

    const projectsById = new Map(actorProjects.map(project => [project.id, project]))
    for (const workspace of await access.listWorkspacesForUser(userId)) {
        if (workspace.role !== 'owner' && workspace.role !== 'admin') continue
        for (const project of await manualStore.listProjectsForWorkspace(workspace.id)) {
            if (isAllowedByApiKeyScope(project.id)) {
                projectsById.set(project.id, project)
            }
        }
    }

    return filterSequential([...projectsById.values()], async project => {
        if (!includeArchived && (await lifecycle.projectState(project.id)) !== 'active') {
            return false
        }
        const workspaceId = await access.getProjectWorkspaceId(project.id)
        return (
            workspaceId !== null &&
            ((await access.canAccessProject(project.id, userId)) ||
                (await access.canManageWorkspace(workspaceId, userId)))
        )
    })
}
