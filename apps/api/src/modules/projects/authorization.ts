import type { AccessStore } from '@postdot/db'

import type { PostdotAuthenticationMethod } from '../../plugins/auth'

export type ProjectRole = 'owner' | 'editor' | 'viewer'

interface ProjectRoleCheck {
    readonly access: AccessStore
    readonly authMethod: PostdotAuthenticationMethod
    readonly minimumRole: ProjectRole
    readonly projectId: string
    readonly userId: string
}

export async function canAccessProjectRole({
    access,
    minimumRole,
    projectId,
    userId,
}: ProjectRoleCheck): Promise<boolean> {
    return await access.canAccessProject(projectId, userId, minimumRole)
}

/**
 * Bounds grantable capabilities by the user's current project role: reading
 * needs any project role, every action beyond reading needs editor on each
 * selected project. Applied at OAuth consent and API key creation so a
 * viewer cannot issue a credential that dispatches work their own session
 * could not perform. Live route guards still enforce roles at call time.
 */
export async function capabilitiesWithinProjectRoles(input: {
    readonly access: AccessStore
    readonly userId: string
    readonly projectIds: readonly string[]
    readonly capabilities: readonly string[]
}): Promise<boolean> {
    for (const capability of input.capabilities) {
        const minimumRole: ProjectRole = capability === 'project:read' ? 'viewer' : 'editor'
        for (const projectId of input.projectIds) {
            if (!(await input.access.canAccessProject(projectId, input.userId, minimumRole))) {
                return false
            }
        }
    }
    return true
}

export function forbiddenProjectMutation() {
    return {
        error: {
            code: 'forbidden',
            message: 'An editor project role is required for this operation',
        },
    } as const
}

export function accountChanged() {
    return {
        error: {
            code: 'account_changed',
            message: 'This request was prepared for a different signed-in account',
        },
    } as const
}
