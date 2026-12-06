import type { PostdotAuthServerActions } from '@postdot/auth'
import type { AccessStore, ResourceLifecycleStore } from '@postdot/db'
import { Type, type Static } from 'typebox'

import type { PostdotAuthenticationMethod } from '../../plugins/auth'
import {
    canManageProjectInvitations,
    canViewProjectAccess,
    hasWorkspaceRole,
} from '../access/people-access'
import { canApiKeyAccessRequest, type PostdotApiKeyPermissions } from './api-key-permissions'

type Scope = { readonly id: string; readonly name: string }
export const personSearchResult = Type.Object({
    kind: Type.Literal('person'),
    id: Type.String(),
    entry: Type.Union([Type.Literal('member'), Type.Literal('invitation')]),
    scope: Type.Union([Type.Literal('project'), Type.Literal('workspace')]),
    scopeId: Type.String(),
    scopeName: Type.String(),
    title: Type.String(),
    description: Type.String(),
})

type PersonSearchResult = Static<typeof personSearchResult>

export async function searchPeople({
    access,
    serverActions,
    lifecycle,
    userId,
    authMethod,
    apiKeyPermissions,
    apiKeyProjectIds,
    projects,
    workspaces,
    query,
}: {
    access: AccessStore
    serverActions: PostdotAuthServerActions
    lifecycle?: ResourceLifecycleStore
    userId: string
    authMethod: PostdotAuthenticationMethod
    apiKeyPermissions?: PostdotApiKeyPermissions
    apiKeyProjectIds: readonly string[] | null
    projects: readonly Scope[]
    workspaces: readonly (Scope & { readonly organizationId: string })[]
    query: string
}): Promise<PersonSearchResult[]> {
    const needle = query.trim().toLowerCase()
    const limit = 10
    const results: PersonSearchResult[] = []
    const invitationsByOrganization = new Map<
        string,
        Awaited<ReturnType<PostdotAuthServerActions['listOrganizationInvitations']>>
    >()

    const canRead = (path: string) =>
        authMethod === 'session' ||
        (apiKeyPermissions !== undefined &&
            canApiKeyAccessRequest('GET', path, apiKeyPermissions, apiKeyProjectIds))

    async function addInvitations(
        scope: PersonSearchResult['scope'],
        target: Scope,
        organizationId: string
    ) {
        let invitations = invitationsByOrganization.get(organizationId)
        if (!invitations) {
            invitations = await serverActions.listOrganizationInvitations({ organizationId })
            invitationsByOrganization.set(organizationId, invitations)
        }
        for (const invitation of invitations) {
            if (results.length === limit) break
            if (invitation.status !== 'pending') continue
            if ((invitation.projectId ?? null) !== (scope === 'project' ? target.id : null)) {
                continue
            }
            add(scope, target, 'invitation', invitation.id, '', invitation.email)
        }
    }

    function add(
        scope: PersonSearchResult['scope'],
        target: Scope,
        entry: PersonSearchResult['entry'],
        id: string,
        name: string,
        email: string
    ) {
        if (!name.toLowerCase().includes(needle) && !email.toLowerCase().includes(needle)) return
        const title = name.trim() || email
        results.push({
            kind: 'person',
            id,
            entry,
            scope,
            scopeId: target.id,
            scopeName: target.name,
            title,
            description: title === email ? '' : email,
        })
    }

    for (const project of projects) {
        if (results.length === limit) return results
        const path = `/api/projects/${encodeURIComponent(project.id)}`
        if (
            !canRead(`${path}/members`) ||
            !(await canViewProjectAccess(project.id, access, userId)) ||
            (lifecycle && (await lifecycle.projectState(project.id)) !== 'active')
        )
            continue

        for (const member of await access.listProjectMemberships(project.id)) {
            if (results.length === limit) return results
            add('project', project, 'member', member.id, member.name, member.email)
        }
        if (
            results.length < limit &&
            canRead(`${path}/invitations`) &&
            (await canManageProjectInvitations(project.id, access, userId))
        ) {
            const organizationId = await access.getProjectWorkspaceOrganizationId(project.id)
            if (organizationId !== null) await addInvitations('project', project, organizationId)
        }
    }

    for (const workspace of workspaces) {
        if (results.length === limit) return results
        const path = `/api/workspaces/${encodeURIComponent(workspace.id)}`
        if (
            !canRead(path) ||
            !(await hasWorkspaceRole(access, workspace.id, userId, 'admin')) ||
            (lifecycle && (await lifecycle.state('workspace', workspace.id)) !== 'active')
        )
            continue

        const { members } = await serverActions.listOrganizationMembers({
            organizationId: workspace.organizationId,
        })
        for (const member of members) {
            if (results.length === limit) return results
            add('workspace', workspace, 'member', member.id, member.user.name, member.user.email)
        }
        if (results.length < limit && canRead(`${path}/invitations`)) {
            await addInvitations('workspace', workspace, workspace.organizationId)
        }
    }
    return results
}
