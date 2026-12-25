import type { PostdotClient } from '@postdot/client'

import type { ActivityEntry } from './activity'
import { parseApiError } from './api'

/**
 * The tags, people, history and notices of a project. The shared client type
 * leaves these routes out, so they are typed here as the server declares them.
 */

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

function settled({ error, status }: Answer<unknown>): void {
    if (error !== null) throw parseApiError(status, error)
}

export type ActivityKind = 'post' | 'publication' | 'comment' | 'approval' | 'channel'
export type ShareableRole = 'editor' | 'viewer'

export interface Invitation {
    readonly id: string
    readonly email: string
    readonly role: string
    readonly status: string
    readonly organizationId: string
    readonly expiresAt: number
}

export interface UserGrant {
    readonly userId: string
    readonly role: 'owner' | ShareableRole
    readonly canApprove: boolean
    readonly requiresApproval: boolean
}

/** What an editor may approve, and whether their own posts wait for somebody. */
export type ApprovalRights = Pick<UserGrant, 'canApprove' | 'requiresApproval'>

interface TagRoutes {
    (args: { readonly tagId: string }): {
        patch(body: { readonly name: string }): Promise<Answer<unknown>>
        readonly archive: { post(): Promise<Answer<unknown>> }
        readonly restore: { post(): Promise<Answer<unknown>> }
    }
    post(body: { readonly name: string }): Promise<Answer<unknown>>
}

interface GrantRoutes {
    (args: { readonly userId: string }): {
        patch(
            body: { readonly role: ShareableRole } & Partial<ApprovalRights>
        ): Promise<Answer<unknown>>
        delete(): Promise<Answer<unknown>>
    }
    get(): Promise<Answer<{ readonly grants: readonly UserGrant[] }>>
    post(body: { readonly userId: string; readonly role: ShareableRole }): Promise<Answer<unknown>>
}

interface InvitationRoutes {
    (args: { readonly invitationId: string }): {
        delete(): Promise<Answer<unknown>>
        readonly resend: { post(): Promise<Answer<unknown>> }
    }
    get(): Promise<Answer<{ readonly invitations: readonly Invitation[] }>>
    post(body: {
        readonly email: string
        readonly role: ShareableRole
    }): Promise<Answer<{ readonly invitation: Invitation }>>
}

interface ProjectRoutes {
    readonly tags: TagRoutes
    readonly 'user-grants': GrantRoutes
    readonly invitations: InvitationRoutes
    readonly activity: {
        get(options: {
            readonly query: {
                readonly limit: number
                readonly kind?: ActivityKind
                readonly cursor?: string
            }
        }): Promise<
            Answer<{
                readonly entries: readonly ActivityEntry[]
                readonly nextCursor: string | null
            }>
        >
    }
}

const project = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }) as unknown as ProjectRoutes

export async function listActivity(
    client: PostdotClient,
    projectId: string,
    options: { readonly kind?: ActivityKind; readonly cursor?: string }
) {
    return read(await project(client, projectId).activity.get({ query: { limit: 60, ...options } }))
}

export async function createTag(client: PostdotClient, projectId: string, name: string) {
    settled(await project(client, projectId).tags.post({ name }))
}

export async function renameTag(
    client: PostdotClient,
    projectId: string,
    tagId: string,
    name: string
) {
    settled(await project(client, projectId).tags({ tagId }).patch({ name }))
}

export async function setTagArchived(
    client: PostdotClient,
    projectId: string,
    tagId: string,
    archived: boolean
) {
    const tag = project(client, projectId).tags({ tagId })
    settled(await (archived ? tag.archive.post() : tag.restore.post()))
}

export async function listGrants(client: PostdotClient, projectId: string) {
    return read(await project(client, projectId)['user-grants'].get()).grants
}

export async function setRole(
    client: PostdotClient,
    projectId: string,
    userId: string,
    role: ShareableRole,
    rights: Partial<ApprovalRights> = {}
) {
    settled(
        await project(client, projectId)
            ['user-grants']({ userId })
            .patch({ role, ...rights })
    )
}

/** For somebody who is already in the workspace: no invitation, the access is there at once. */
export async function giveAccess(
    client: PostdotClient,
    projectId: string,
    userId: string,
    role: ShareableRole
) {
    settled(await project(client, projectId)['user-grants'].post({ userId, role }))
}

export async function removePerson(client: PostdotClient, projectId: string, userId: string) {
    settled(await project(client, projectId)['user-grants']({ userId }).delete())
}

export async function listInvitations(client: PostdotClient, projectId: string) {
    return read(await project(client, projectId).invitations.get()).invitations.filter(
        ({ status }) => status === 'pending'
    )
}

export async function invite(
    client: PostdotClient,
    projectId: string,
    email: string,
    role: ShareableRole
) {
    return read(await project(client, projectId).invitations.post({ email, role })).invitation
}

export async function cancelInvitation(
    client: PostdotClient,
    projectId: string,
    invitationId: string
) {
    settled(await project(client, projectId).invitations({ invitationId }).delete())
}

export async function resendInvitation(
    client: PostdotClient,
    projectId: string,
    invitationId: string
) {
    settled(await project(client, projectId).invitations({ invitationId }).resend.post())
}

/** The page where the person invited joins, on the installation itself. */
export function invitationLink(
    serverUrl: string,
    projectId: string,
    { id, organizationId }: Pick<Invitation, 'id' | 'organizationId'>
): string {
    const params = new URLSearchParams({ invitationId: id, organizationId, projectId })
    return `${serverUrl}/invite?${params.toString()}`
}

interface NoticeRoutes {
    (args: { readonly notificationId: string }): {
        readonly read: { post(): Promise<Answer<unknown>> }
        readonly archive: { post(): Promise<Answer<unknown>> }
    }
}

const notices = (client: PostdotClient) => client.api.notifications as unknown as NoticeRoutes

export async function markRead(client: PostdotClient, ids: readonly string[]): Promise<void> {
    for (const notificationId of ids) settled(await notices(client)({ notificationId }).read.post())
}

export async function archiveNotices(client: PostdotClient, ids: readonly string[]) {
    for (const notificationId of ids)
        settled(await notices(client)({ notificationId }).archive.post())
}
