import type { AccessStore } from '@postdot/db'

import type { PostdotAuthenticationMethod } from '../../plugins/auth'

export type ProjectRole = 'owner' | 'editor' | 'viewer'

interface ProjectRoleCheck {
    readonly access: AccessStore
    readonly authMethod?: PostdotAuthenticationMethod
    /**
     * The projects an API key is limited to, when it is limited (`null` or absent means
     * every project the key owner can access). A project outside the scope refuses here
     * even when the owner holds a grant, matching the auth middleware's hidden 404.
     */
    readonly apiKeyProjectIds?: readonly string[] | null
    readonly minimumRole: ProjectRole
    readonly projectId: string
    readonly userId: string
}

export async function canAccessProjectRole({
    access,
    apiKeyProjectIds,
    minimumRole,
    projectId,
    userId,
}: ProjectRoleCheck): Promise<boolean> {
    if (apiKeyProjectIds != null && !apiKeyProjectIds.includes(projectId)) return false
    return await access.canAccessProject(projectId, userId, minimumRole)
}

/**
 * A project read needs a live project grant for the caller and, for an API key limited
 * to some projects, this project inside that key's scope. Either failure stays a
 * hidden 404 at the route, the same answer the stores give for a project the caller
 * cannot see.
 */
export async function canReadProject({
    access,
    apiKeyProjectIds,
    projectId,
    userId,
}: Omit<ProjectRoleCheck, 'authMethod' | 'minimumRole'>): Promise<boolean> {
    return canAccessProjectRole({
        access,
        apiKeyProjectIds,
        minimumRole: 'viewer',
        projectId,
        userId,
    })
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
