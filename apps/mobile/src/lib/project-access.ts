import type { PostdotClient } from '@postdot/client'

import { MobileApiError, parseApiError } from './api'
import type { ShareableRole } from './project-care'
import { refusalWord } from './refusals'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** Access given to people already in the workspace, one by one or by group. */

export interface WorkspacePerson {
    readonly userId: string
    readonly name: string
    readonly email: string
}

export interface WorkspaceGroup {
    readonly id: string
    readonly name: string
    readonly isDefault: boolean
}

export interface Workspace {
    readonly members: readonly WorkspacePerson[]
    readonly teams: readonly WorkspaceGroup[]
}

export interface TeamGrant {
    readonly teamId: string
    readonly teamName: string
    readonly role: 'owner' | ShareableRole
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

/** The routes the shared client type leaves out, as the server declares them. */
interface TeamGrantRoutes {
    (args: { readonly teamId: string }): {
        patch(body: { readonly role: ShareableRole }): Promise<Answer<unknown>>
        delete(): Promise<Answer<unknown>>
    }
    get(): Promise<Answer<{ readonly grants: readonly TeamGrant[] }>>
    post(body: { readonly teamId: string; readonly role: ShareableRole }): Promise<Answer<unknown>>
}

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

function settled({ error, status }: Answer<unknown>): void {
    if (error !== null) throw parseApiError(status, error)
}

const teamGrants = (client: PostdotClient, projectId: string) =>
    (
        client.api.projects({ projectId }) as unknown as {
            readonly 'team-grants': TeamGrantRoutes
        }
    )['team-grants']

/** Null for whoever is not in the workspace of the project. */
export async function readWorkspace(
    client: PostdotClient,
    workspaceId: string
): Promise<Workspace | null> {
    const route = client.api.workspaces({ workspaceId }) as unknown as {
        get(): Promise<Answer<Workspace>>
    }
    try {
        return read(await route.get())
    } catch (caught) {
        if (caught instanceof MobileApiError && [403, 404].includes(caught.status)) return null
        throw caught
    }
}

export async function listTeamGrants(client: PostdotClient, projectId: string) {
    return read(await teamGrants(client, projectId).get()).grants
}

export async function giveTeamAccess(
    client: PostdotClient,
    projectId: string,
    teamId: string,
    role: ShareableRole
) {
    settled(await teamGrants(client, projectId).post({ teamId, role }))
}

export async function setTeamRole(
    client: PostdotClient,
    projectId: string,
    teamId: string,
    role: ShareableRole
) {
    settled(await teamGrants(client, projectId)({ teamId }).patch({ role }))
}

export async function removeTeam(client: PostdotClient, projectId: string, teamId: string) {
    settled(await teamGrants(client, projectId)({ teamId }).delete())
}

const seededGroups: Readonly<Record<string, StudioMessageKey>> = {
    Administrators: studioKey('access_workspace_group_administrators'),
    Editors: studioKey('access_workspace_group_editors'),
    Reviewers: studioKey('access_workspace_group_reviewers'),
    Viewers: studioKey('access_workspace_group_viewers'),
}

/**
 * The groups every workspace begins with are stored in English and said in the language of the
 * person, until somebody renames them. Null for a name that is said as it is.
 */
export function seededGroupWord(
    workspaceId: string,
    { id, name, isDefault }: WorkspaceGroup
): StudioMessageKey | null {
    const word = seededGroups[name]
    return isDefault &&
        word !== undefined &&
        id === `postdot-workspace-team:${workspaceId}:${name.toLowerCase()}`
        ? word
        : null
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    owner_membership_protected: studioKey('access_project_owner_protected'),
    self_membership_update: studioKey('access_project_self_protected'),
    workspace_member_requires_grant: studioKey('access_project_workspace_member_requires_grant'),
    inherited_membership: studioKey('access_project_inherited_protected'),
    organization_operation_failed: studioKey('access_project_invitation_failed'),
    invitation_not_pending: studioKey('access_invitation_not_pending'),
}

export const accessRefusal = (error: unknown): StudioMessageKey =>
    (error instanceof MobileApiError ? refusals[error.code] : undefined) ?? refusalWord(error)
