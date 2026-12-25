import type { PostdotClient } from '@postdot/client'

import { MobileApiError, unwrap } from './api'

/** One project that publishes, or published, to a channel. */
export interface ChannelUsage {
    readonly projectId: string
    readonly name: string
    readonly state: 'active' | 'detached'
    readonly canAcceptManagement?: boolean
}

export interface ChannelSharing {
    readonly channel: {
        readonly revision: number
        readonly canShare: boolean
        readonly management:
            | { readonly kind: 'workspace' }
            | {
                  readonly kind: 'project'
                  /** Null for a project the person cannot open. */
                  readonly project: { readonly id: string; readonly name: string } | null
              }
    }
    readonly usages: readonly ChannelUsage[]
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

/** The routes the shared client type leaves out, as the server declares them. */
interface SharingRoutes {
    readonly sharing: { get(): Promise<Answer<ChannelSharing>> }
    readonly attachments: ((args: { readonly attachedProjectId: string }) => {
        readonly withdraw: {
            post(body: {
                readonly expectedRevision: number
                readonly lastAttachment?: 'archive'
            }): Promise<Answer<unknown>>
        }
    }) & {
        post(body: {
            readonly projectId: string
            readonly expectedRevision: number
        }): Promise<Answer<unknown>>
    }
    readonly management: {
        post(body: {
            readonly projectId: string
            readonly expectedRevision: number
        }): Promise<Answer<unknown>>
    }
}

const routes = (client: PostdotClient, projectId: string, channelId: string) =>
    client.api.projects({ projectId }).channels({ channelId }) as unknown as SharingRoutes

export async function readSharing(client: PostdotClient, projectId: string, channelId: string) {
    return unwrap(await routes(client, projectId, channelId).sharing.get())
}

export async function attachProject(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    target: { readonly projectId: string; readonly expectedRevision: number }
) {
    unwrap(await routes(client, projectId, channelId).attachments.post(target))
}

/** The last project takes the channel with it: the server wants to hear `archive` for that. */
export async function withdrawProject(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    target: { readonly projectId: string; readonly expectedRevision: number },
    archive: boolean
) {
    unwrap(
        await routes(client, projectId, channelId)
            .attachments({ attachedProjectId: target.projectId })
            .withdraw.post({
                expectedRevision: target.expectedRevision,
                ...(archive ? { lastAttachment: 'archive' as const } : {}),
            })
    )
}

export async function transferManagement(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    target: { readonly projectId: string; readonly expectedRevision: number }
) {
    unwrap(await routes(client, projectId, channelId).management.post(target))
}

export const isLastProject = (error: unknown): boolean =>
    error instanceof MobileApiError && error.code === 'retirement_required'

/** The projects of the list, those that use the channel first, and who could manage it next. */
export function sharingChoices(
    { channel, usages }: ChannelSharing,
    workspaceProjects: readonly { readonly id: string; readonly name: string }[]
) {
    const using = usages.filter(({ state }) => state === 'active')
    const manager = channel.management.kind === 'project' ? channel.management.project : null
    return {
        using,
        available: workspaceProjects.filter(
            ({ id }) => !using.some(({ projectId }) => projectId === id)
        ),
        managers: using.filter(
            ({ projectId, canAcceptManagement }) =>
                canAcceptManagement === true && projectId !== manager?.id
        ),
    }
}
