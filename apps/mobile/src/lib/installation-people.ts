import type { PostdotClient } from '@postdot/client'

import { MobileApiError } from './api'
import { refusalWord } from './refusals'
import { read, routesOf, settled, type Answer, type Call } from './routes'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** Somebody with an account on the installation. */
export interface InstallationMember {
    readonly userId: string
    readonly name: string
    readonly email: string
    readonly role: 'admin' | 'member'
    readonly state: 'enabled' | 'disabled'
}

export interface InstallationInvitation {
    readonly id: string
    readonly targetEmail: string
    readonly state: string
    readonly expiresAt: number
}

export interface InstallationPeople {
    /** The person's own account, whose access somebody else decides. */
    readonly me: string | null
    readonly members: readonly InstallationMember[]
    readonly invitations: readonly InstallationInvitation[]
    /** How many preferences the assistant keeps for each person. Their text is never given. */
    readonly memories: Readonly<Record<string, number>>
}

type MemberChange = Partial<Pick<InstallationMember, 'role' | 'state'>>

interface Routes {
    readonly access: {
        readonly get: Call<{ readonly membership: { readonly userId: string } | null }>
        readonly members: {
            (args: { readonly userId: string }): { readonly patch: Call<unknown, MemberChange> }
            readonly get: Call<{ readonly members: readonly InstallationMember[] }>
        }
        readonly invitations: {
            (args: { readonly invitationId: string }): { readonly delete: Call<unknown> }
            readonly get: Call<{ readonly invitations: readonly InstallationInvitation[] }>
            readonly post: Call<{ readonly token: string }, { readonly targetEmail: string }>
        }
    }
    readonly settings: {
        readonly assistant: {
            readonly memories: {
                readonly get: Call<{
                    readonly members: readonly { readonly userId: string; readonly count: number }[]
                }>
                readonly delete: (
                    body: undefined,
                    options: {
                        readonly query: { readonly confirm: 'true'; readonly userId: string }
                    }
                ) => Promise<Answer<unknown>>
            }
        }
    }
}

const routes = (client: PostdotClient) => routesOf<Routes>(client)

export async function readInstallationPeople(client: PostdotClient): Promise<InstallationPeople> {
    const { access, settings } = routes(client)
    const [summary, { members }, { invitations }, memories] = await Promise.all([
        access.get().then(read),
        access.members.get().then(read),
        access.invitations.get().then(read),
        // Only a line under a name: the page does not wait for an assistant that is not there.
        settings.assistant.memories
            .get()
            .then(read)
            .catch(() => ({ members: [] })),
    ])
    return {
        me: summary.membership?.userId ?? null,
        members,
        invitations: invitations.filter(({ state }) => state === 'pending'),
        memories: Object.fromEntries(memories.members.map(({ userId, count }) => [userId, count])),
    }
}

export async function changeMember(client: PostdotClient, userId: string, change: MemberChange) {
    settled(await routes(client).access.members({ userId }).patch(change))
}

/** Gives the link that lets the person in. The server never gives it again. */
export async function inviteToInstallation(
    client: PostdotClient,
    serverUrl: string,
    targetEmail: string
): Promise<string> {
    const { token } = read(await routes(client).access.invitations.post({ targetEmail }))
    return `${serverUrl.replace(/\/+$/u, '')}/invite?token=${encodeURIComponent(token)}`
}

export async function revokeInstallationInvitation(client: PostdotClient, invitationId: string) {
    settled(await routes(client).access.invitations({ invitationId }).delete())
}

export async function eraseMemories(client: PostdotClient, userId: string) {
    const query = { confirm: 'true', userId } as const
    settled(await routes(client).settings.assistant.memories.delete(undefined, { query }))
}

const reasons: Readonly<Record<string, StudioMessageKey>> = {
    last_admin: studioKey('access_last_admin'),
    self_membership_update: studioKey('access_self_membership_update'),
    invalid_invitation: studioKey('access_invalid_invitation'),
    invitation_not_pending: studioKey('access_invitation_not_pending'),
}

export const peopleRefusal = (error: unknown): StudioMessageKey =>
    (error instanceof MobileApiError ? reasons[error.code] : undefined) ?? refusalWord(error)
