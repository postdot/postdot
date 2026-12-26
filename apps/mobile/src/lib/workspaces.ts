import type { PostdotClient } from '@postdot/client'

import { listProjects, MobileApiError } from './api'
import type { ChannelHealth } from './channel-care'
import type { ChannelUsage } from './channel-sharing'
import { supportedLocales } from './i18n'
import type { Identity } from './identity'
import { listTeamGrants, seededGroupWord, type TeamGrant } from './project-access'
import { refusalWord } from './refusals'
import { read, routesOf, settled, type Call } from './routes'
import { studioKey, studioMessage, type StudioMessageKey } from './studio-messages'

/** A workspace: who is in it, for whom it works, and the channels its projects share. */

export type WorkspaceRole = 'owner' | 'admin' | 'member'

export interface ListedWorkspace extends Identity {
    readonly id: string
    readonly name: string
    readonly role: WorkspaceRole
}

export interface WorkspaceMember {
    readonly id: string
    readonly userId: string
    readonly name: string
    readonly email: string
    /** Several roles come as one text, with commas. */
    readonly role: string
}

export interface WorkspaceTeam {
    readonly id: string
    readonly name: string
    readonly memberCount: number
    readonly isDefault: boolean
}

export interface WorkspaceInvitation {
    readonly id: string
    readonly email: string
    readonly role: string
    readonly teamId?: string
    readonly status: string
    readonly expiresAt: number
}

export interface ClientOfWorkspace {
    readonly id: string
    readonly name: string
    /** The hue somebody chose, or null for the one its identity gives. */
    readonly color: number | null
}

export type LinkDays = 7 | 30 | 90
export type LinkPage = 'calendar' | 'report'

export interface ClientLink {
    readonly id: string
    readonly label: string
    readonly kind: LinkPage
    readonly state: 'active' | 'revoked' | 'expired'
    readonly expiresAt: number | null
}

export interface NewClientLink {
    readonly kind: LinkPage
    readonly label: string
    readonly expiresInDays: LinkDays | null
    /** Of a calendar only. */
    readonly includeDrafts?: boolean
    /** Of a report only. */
    readonly periodDays?: LinkDays
}

export interface WorkspaceChannel {
    readonly id: string
    readonly name: string
    readonly profileId: string
    readonly imageUrl?: string | null
    readonly connectionState: 'active' | 'reconnect_required' | 'revoked' | 'none'
    readonly state: 'active' | 'archived'
    readonly executionMode?: 'automatic' | 'manual'
    readonly management:
        | { readonly kind: 'workspace' }
        | {
              readonly kind: 'project'
              readonly project: { readonly id: string; readonly name: string } | null
          }
    readonly usages: readonly ChannelUsage[]
}

interface HealthOfChannel {
    readonly channelId: string
    readonly health: {
        readonly state: ChannelHealth
        readonly reconnectAt: number | null
        readonly tokenExpiresAt: number | null
    }
}

interface WorkspaceRoutes {
    readonly get: Call<{
        readonly membership: { readonly role: WorkspaceRole }
        readonly members: readonly WorkspaceMember[]
        readonly teams: readonly WorkspaceTeam[]
    }>
    readonly name: { readonly put: Call<unknown, { readonly name: string }> }
    members(args: { readonly memberId: string }): {
        readonly patch: Call<unknown, { readonly role: 'admin' | 'member' }>
        readonly delete: Call<unknown>
    }
    readonly teams: {
        (args: { readonly teamId: string }): {
            readonly patch: Call<unknown, { readonly name: string }>
            readonly delete: Call<unknown>
            readonly members: {
                (args: { readonly userId: string }): { readonly delete: Call<unknown> }
                readonly get: Call<{ readonly members: readonly { readonly userId: string }[] }>
                readonly post: Call<unknown, { readonly userId: string }>
            }
        }
        readonly post: Call<unknown, { readonly name: string }>
    }
    readonly invitations: {
        (args: { readonly invitationId: string }): { readonly delete: Call<unknown> }
        readonly get: Call<{ readonly invitations: readonly WorkspaceInvitation[] }>
        readonly post: Call<
            { readonly invitation: WorkspaceInvitation },
            {
                readonly email: string
                readonly teamId?: string
                readonly role?: 'admin' | 'member'
                readonly resend?: boolean
            }
        >
    }
    readonly clients: {
        (args: { readonly clientId: string }): {
            readonly patch: Call<unknown, Partial<Pick<ClientOfWorkspace, 'name' | 'color'>>>
            readonly delete: Call<unknown>
            readonly 'share-links': {
                (args: { readonly shareLinkId: string }): { readonly delete: Call<unknown> }
                readonly get: Call<{ readonly links: readonly ClientLink[] }>
                readonly post: Call<{ readonly url: string }, NewClientLink>
            }
        }
        readonly get: Call<{ readonly clients: readonly ClientOfWorkspace[] }>
        readonly post: Call<unknown, { readonly name: string }>
    }
    readonly channels: {
        readonly get: Call<
            {
                readonly channels: readonly WorkspaceChannel[]
                readonly projects: readonly {
                    readonly id: string
                    readonly clientId: string | null
                }[]
            },
            { readonly query: { readonly includeArchived: boolean } }
        >
    }
    readonly 'connection-health': {
        readonly get: Call<{ readonly channels: readonly HealthOfChannel[] }>
    }
}

interface Routes {
    readonly workspaces: ((args: { readonly workspaceId: string }) => WorkspaceRoutes) & {
        readonly get: Call<
            {
                readonly workspaces: readonly ListedWorkspace[]
                readonly canCreateWorkspace: boolean
            },
            { readonly query: { readonly includeArchived: boolean } }
        >
        readonly post: Call<{ readonly workspace: ListedWorkspace }, { readonly name: string }>
    }
}

const routes = (client: PostdotClient) => routesOf<Routes>(client).workspaces
const at = (client: PostdotClient, workspaceId: string) => routes(client)({ workspaceId })

export const managesWorkspace = (role: string): boolean => role === 'owner' || role === 'admin'

export const highestRole = (role: string): WorkspaceRole => {
    const roles = role.split(',').map(part => part.trim())
    return (['owner', 'admin'] as const).find(one => roles.includes(one)) ?? 'member'
}

export interface WorkspaceList {
    readonly workspaces: readonly ListedWorkspace[]
    /** Whoever runs the installation makes them. */
    readonly canCreate: boolean
}

/** Empty for whoever may not list them, such as a key held to a few projects. */
export async function readWorkspaces(client: PostdotClient): Promise<WorkspaceList> {
    try {
        const { workspaces, canCreateWorkspace } = read(
            await routes(client).get({ query: { includeArchived: false } })
        )
        return { workspaces, canCreate: canCreateWorkspace }
    } catch (caught) {
        if (caught instanceof MobileApiError && caught.status === 403)
            return { workspaces: [], canCreate: false }
        throw caught
    }
}

export async function createWorkspace(client: PostdotClient, name: string): Promise<string> {
    return read(await routes(client).post({ name })).workspace.id
}

export async function renameWorkspace(client: PostdotClient, workspaceId: string, name: string) {
    settled(await at(client, workspaceId).name.put({ name }))
}

export interface TeamProject {
    readonly id: string
    readonly name: string
    readonly role: TeamGrant['role']
}

export interface WorkspacePeople {
    readonly canManage: boolean
    readonly members: readonly WorkspaceMember[]
    readonly teams: readonly (WorkspaceTeam & {
        readonly userIds: readonly string[]
        /** What it opens. Empty for whoever does not manage the workspace. */
        readonly projects: readonly TeamProject[]
    })[]
    readonly invitations: readonly WorkspaceInvitation[]
}

export async function readWorkspacePeople(
    client: PostdotClient,
    workspaceId: string
): Promise<WorkspacePeople> {
    const route = at(client, workspaceId)
    const { membership, members, teams } = read(await route.get())
    const canManage = managesWorkspace(membership.role)
    const [inTeams, invitations, grants] = await Promise.all([
        Promise.all(teams.map(({ id }) => route.teams({ teamId: id }).members.get().then(read))),
        canManage ? route.invitations.get().then(read) : { invitations: [] },
        canManage ? readProjectGrants(client, workspaceId) : [],
    ])
    return {
        canManage,
        members,
        teams: teams.map((team, index) => ({
            ...team,
            userIds: inTeams[index]!.members.map(({ userId }) => userId),
            projects: grants
                .filter(({ teamId }) => teamId === team.id)
                .map(({ project, role }) => ({ ...project, role })),
        })),
        invitations: invitations.invitations.filter(({ status }) => status === 'pending'),
    }
}

async function readProjectGrants(client: PostdotClient, workspaceId: string) {
    const projects = (await listProjects(client)).filter(
        project => project.workspaceId === workspaceId
    )
    const grants = await Promise.all(
        projects.map(async ({ id, name }) =>
            (await listTeamGrants(client, id)).map(grant => ({ ...grant, project: { id, name } }))
        )
    )
    return grants.flat()
}

export async function setWorkspaceRole(
    client: PostdotClient,
    workspaceId: string,
    memberId: string,
    role: 'admin' | 'member'
) {
    settled(await at(client, workspaceId).members({ memberId }).patch({ role }))
}

export async function removeFromWorkspace(
    client: PostdotClient,
    workspaceId: string,
    memberId: string
) {
    settled(await at(client, workspaceId).members({ memberId }).delete())
}

export async function createTeam(client: PostdotClient, workspaceId: string, name: string) {
    settled(await at(client, workspaceId).teams.post({ name }))
}

export async function renameTeam(
    client: PostdotClient,
    workspaceId: string,
    teamId: string,
    name: string
) {
    settled(await at(client, workspaceId).teams({ teamId }).patch({ name }))
}

export async function deleteTeam(client: PostdotClient, workspaceId: string, teamId: string) {
    settled(await at(client, workspaceId).teams({ teamId }).delete())
}

export async function setInTeam(
    client: PostdotClient,
    workspaceId: string,
    teamId: string,
    userId: string,
    isIn: boolean
) {
    const { members } = at(client, workspaceId).teams({ teamId })
    settled(await (isIn ? members.post({ userId }) : members({ userId }).delete()))
}

export async function inviteToWorkspace(
    client: PostdotClient,
    workspaceId: string,
    email: string,
    teamId: string
): Promise<WorkspaceInvitation> {
    return read(await at(client, workspaceId).invitations.post({ email, teamId })).invitation
}

/** The server sends the same invitation again when it is asked for as it was. */
export async function resendToWorkspace(
    client: PostdotClient,
    workspaceId: string,
    { email, teamId, role }: WorkspaceInvitation
) {
    settled(
        await at(client, workspaceId).invitations.post({
            email,
            role: highestRole(role) === 'member' ? 'member' : 'admin',
            resend: true,
            ...(teamId === undefined ? {} : { teamId }),
        })
    )
}

export async function cancelWorkspaceInvitation(
    client: PostdotClient,
    workspaceId: string,
    invitationId: string
) {
    settled(await at(client, workspaceId).invitations({ invitationId }).delete())
}

/** The page where the person invited joins, on the installation itself. */
export const workspaceInvitationLink = (serverUrl: string, invitationId: string): string =>
    `${serverUrl}/invite?${new URLSearchParams({ invitationId }).toString()}`

/**
 * A group the workspace began with is stored in English and read in every language. Saved again
 * under the word somebody read, it would keep that word for everyone.
 */
export function isSameTeamName(
    workspaceId: string,
    team: Pick<WorkspaceTeam, 'id' | 'name' | 'isDefault'>,
    typed: string
): boolean {
    const word = seededGroupWord(workspaceId, team)
    return (
        typed === team.name ||
        (word !== null &&
            supportedLocales.some(locale => studioMessage(locale, word, {}, String) === typed))
    )
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    workspace_operation_failed: studioKey('access_workspace_groups_action_failed'),
    workspace_owner_protected: studioKey('access_workspace_owner_protected'),
    workspace_self_update: studioKey('access_workspace_self_update'),
    workspace_self_removal: studioKey('access_workspace_self_removal'),
    workspace_last_admin: studioKey('access_workspace_last_admin'),
}

export const workspaceRefusal = (error: unknown): StudioMessageKey =>
    (error instanceof MobileApiError ? refusals[error.code] : undefined) ?? refusalWord(error)

/** The hues Studio offers for a client. */
export const clientHues = [18, 48, 95, 150, 195, 230, 275, 325] as const

export async function listClients(client: PostdotClient, workspaceId: string) {
    return read(await at(client, workspaceId).clients.get()).clients
}

export async function createClient(client: PostdotClient, workspaceId: string, name: string) {
    settled(await at(client, workspaceId).clients.post({ name }))
}

export async function changeClient(
    client: PostdotClient,
    workspaceId: string,
    clientId: string,
    change: Partial<Pick<ClientOfWorkspace, 'name' | 'color'>>
) {
    settled(await at(client, workspaceId).clients({ clientId }).patch(change))
}

export async function deleteClient(client: PostdotClient, workspaceId: string, clientId: string) {
    settled(await at(client, workspaceId).clients({ clientId }).delete())
}

const links = (client: PostdotClient, workspaceId: string, clientId: string) =>
    at(client, workspaceId).clients({ clientId })['share-links']

/** The links that still open come first. */
export async function listClientLinks(
    client: PostdotClient,
    workspaceId: string,
    clientId: string
): Promise<readonly ClientLink[]> {
    return [...read(await links(client, workspaceId, clientId).get()).links].sort(
        (one, other) => Number(one.state !== 'active') - Number(other.state !== 'active')
    )
}

/** Gives the address, which the server tells only once. */
export async function createClientLink(
    client: PostdotClient,
    workspaceId: string,
    clientId: string,
    link: NewClientLink
): Promise<string> {
    return read(await links(client, workspaceId, clientId).post(link)).url
}

export async function turnOffClientLink(
    client: PostdotClient,
    workspaceId: string,
    clientId: string,
    shareLinkId: string
) {
    settled(await links(client, workspaceId, clientId)({ shareLinkId }).delete())
}

export interface WorkspaceChannels {
    readonly channels: readonly (WorkspaceChannel & {
        readonly health: ChannelHealth | null
        /** When its connection stops working, for one that is about to. */
        readonly lapsesAt: number | null
    })[]
    readonly clientOfProject: Readonly<Record<string, string | null>>
}

export async function readWorkspaceChannels(
    client: PostdotClient,
    workspaceId: string
): Promise<WorkspaceChannels> {
    const route = at(client, workspaceId)
    const [listed, health] = await Promise.all([
        route.channels.get({ query: { includeArchived: true } }).then(read),
        // Without what was last observed, the state of the connection still shows.
        route['connection-health']
            .get()
            .then(read)
            .catch(() => ({ channels: [] as readonly HealthOfChannel[] })),
    ])
    const known = new Map(health.channels.map(entry => [entry.channelId, entry.health]))
    return {
        channels: listed.channels.map(channel => {
            const observed = known.get(channel.id)
            return {
                ...channel,
                health: observed?.state ?? null,
                lapsesAt:
                    observed === undefined || observed.state === 'healthy'
                        ? null
                        : (observed.reconnectAt ?? observed.tokenExpiresAt),
            }
        }),
        clientOfProject: Object.fromEntries(
            listed.projects.map(({ id, clientId }) => [id, clientId])
        ),
    }
}

/** The channels a client's projects publish to, or those that serve no client. */
export function servesClient(
    { usages }: Pick<WorkspaceChannel, 'usages'>,
    clientOfProject: WorkspaceChannels['clientOfProject'],
    /** Null for the channels of nobody. */
    clientId: string | null
): boolean {
    const served = usages
        .filter(({ state }) => state === 'active')
        .map(({ projectId }) => clientOfProject[projectId] ?? null)
    return clientId === null ? served.every(id => id === null) : served.includes(clientId)
}
