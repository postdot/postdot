import { requireNonBlank } from '@postdot/core'

import type { DatabaseHandle } from '../client'
import { managesWorkspace } from '../live-project-grant'

/**
 * The approval switches one project member holds on their own direct grant.
 *
 * `role` is null when the member holds the project through a team instead of a
 * direct grant; that member keeps the project defaults and cannot be edited
 * from People.
 */
export interface ProjectMemberApprovalPolicy {
    readonly role: 'owner' | 'editor' | 'viewer' | null
    readonly canApprove: boolean
    readonly requiresApproval: boolean
}

/**
 * What a member could do before the approval policy existed: any editor could
 * decide another member's request, and nobody needed approval to schedule.
 * Every member who is not in `project_user_grants` — a team-granted member, or
 * a person acting through an API key for a user who holds no direct grant —
 * keeps exactly that.
 */
export const defaultProjectMemberApprovalPolicy: ProjectMemberApprovalPolicy = {
    role: null,
    canApprove: true,
    requiresApproval: false,
}

interface ProjectMemberApprovalPolicyRow {
    readonly role: 'owner' | 'editor' | 'viewer'
    readonly canApprove: number
    readonly requiresApproval: number
}

export function createProjectMemberApprovalPolicyReader(database: DatabaseHandle) {
    const loadPolicyStatement = database.sql.statement<
        ProjectMemberApprovalPolicyRow,
        [projectId: string, userId: string]
    >(`
        select role,
               can_approve as canApprove,
               requires_approval as requiresApproval
        from project_user_grants
        where project_id = ?1
          and user_id = ?2
    `)
    /** Who runs the workspace runs its projects, whatever an older grant says. */
    const loadManagerStatement = database.sql.statement<
        { readonly id: string },
        [projectId: string, userId: string]
    >(`
        select member.id
        from projects
        inner join workspaces on workspaces.id = projects.workspace_id
        inner join member
            on member.organization_id = workspaces.organization_id
           and member.user_id = ?2
           and ${managesWorkspace('member')}
        where projects.id = ?1
    `)

    return async function loadProjectMemberApprovalPolicy(
        projectId: string,
        userId: string
    ): Promise<ProjectMemberApprovalPolicy> {
        const row = await loadPolicyStatement.get(
            requireNonBlank(projectId, 'projectId'),
            requireNonBlank(userId, 'userId')
        )
        if (
            (row === null || row.role !== 'owner') &&
            (await loadManagerStatement.get(projectId, userId)) !== null
        )
            return { role: row?.role ?? null, canApprove: true, requiresApproval: false }
        if (row === null) return defaultProjectMemberApprovalPolicy
        // A project owner is the project's manager: they decide other people's
        // requests and never wait for approval on their own.
        if (row.role === 'owner')
            return { role: 'owner', canApprove: true, requiresApproval: false }
        return {
            role: row.role,
            canApprove: row.canApprove === 1,
            requiresApproval: row.requiresApproval === 1,
        }
    }
}

/**
 * Whether a person may decide, signed in themselves, what one of their agents asked for: they hold
 * approval rights and their own posts need nobody else's approval.
 */
export const decidesOwnAgents = (policy: ProjectMemberApprovalPolicy): boolean =>
    policy.canApprove && !policy.requiresApproval
