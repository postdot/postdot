import type { AccessStore } from '@postdot/db'

export async function getProjectWorkspace(projectId: string, access: AccessStore) {
    const workspaceId = await access.getProjectWorkspaceId(projectId)
    return workspaceId === null ? null : access.getWorkspace(workspaceId)
}

export async function canManageProjectInvitations(
    projectId: string,
    access: AccessStore,
    userId: string
): Promise<boolean> {
    const workspace = await getProjectWorkspace(projectId, access)
    return workspace !== null && (await access.canManageWorkspace(workspace.id, userId))
}

export async function canViewProjectAccess(
    projectId: string,
    access: AccessStore,
    userId: string
): Promise<boolean> {
    if (await access.canAccessProject(projectId, userId, 'viewer')) return true

    const workspaceId = await access.getProjectWorkspaceId(projectId)
    return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
}

export async function hasWorkspaceRole(
    access: AccessStore,
    workspaceId: string,
    userId: string,
    required: 'member' | 'admin'
): Promise<boolean> {
    const membership = await access.getWorkspaceMembership(workspaceId, userId)
    if (membership === null) return false
    if (required === 'member') return true
    return await access.canManageWorkspace(workspaceId, userId)
}
