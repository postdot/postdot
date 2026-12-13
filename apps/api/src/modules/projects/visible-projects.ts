import type { AccessStore, ResourceLifecycleStore, ResourceState } from '@postdot/db'

import type { ManualStore } from './types'

export type VisibleProject = Awaited<ReturnType<ManualStore['listProjects']>>[number]

/**
 * The projects a user may see, exactly as the project list computes them:
 * actor projects plus every project in a workspace the user manages, narrowed
 * by an API key's project scope, filtered by lifecycle state, and finally
 * confirmed against project access or workspace management rights. Aggregate
 * surfaces reuse this so they can never widen what the list already shows.
 *
 * The list is a dashboard hot path, so every check that can answer for the
 * whole page does: grant memberships and lifecycle states arrive in one query
 * each, the workspace a project belongs to comes from the project row itself,
 * and workspace management is resolved once per workspace rather than once per
 * project. Asking for archived projects skips the lifecycle reads entirely,
 * because no candidate is filtered by state.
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

    const candidates = [...projectsById.values()]
    const workspaceIdsByProject = new Map<string, string>()
    for (const project of candidates) {
        if (project.workspaceId !== null) {
            workspaceIdsByProject.set(project.id, project.workspaceId)
        }
    }

    // Archived projects are listed as they are, so the two lifecycle reads only
    // run when a state filter is actually applied.
    const projectStates: ReadonlyMap<string, ResourceState> = includeArchived
        ? new Map()
        : await lifecycle.states(
              'project',
              candidates.map(project => project.id)
          )
    const workspaceStates: ReadonlyMap<string, ResourceState> = includeArchived
        ? new Map()
        : await lifecycle.states('workspace', [...new Set(workspaceIdsByProject.values())])

    // `canAccessProject` accepts every project role, so the membership set is the
    // same answer for the whole page instead of one membership read per project.
    const memberProjectIds = new Set(
        (await access.listProjectMembershipsForUser(userId)).map(membership => membership.projectId)
    )
    const managedWorkspaces = new Map<string, Promise<boolean>>()
    function canManageWorkspace(workspaceId: string): Promise<boolean> {
        const cached = managedWorkspaces.get(workspaceId)
        if (cached !== undefined) return cached
        const pending = access.canManageWorkspace(workspaceId, userId)
        managedWorkspaces.set(workspaceId, pending)
        return pending
    }

    function isActive(projectId: string, workspaceId: string): boolean {
        const own: ResourceState = projectStates.get(projectId) ?? 'active'
        if (own !== 'active') return false
        return (workspaceStates.get(workspaceId) ?? 'active') === 'active'
    }

    const visible: VisibleProject[] = []
    for (const project of candidates) {
        const workspaceId = workspaceIdsByProject.get(project.id)
        if (workspaceId === undefined) continue
        if (!includeArchived && !isActive(project.id, workspaceId)) continue
        if (!memberProjectIds.has(project.id) && !(await canManageWorkspace(workspaceId))) continue
        visible.push(project)
    }

    return visible
}
