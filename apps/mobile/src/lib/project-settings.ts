import type { PostdotClient } from '@postdot/client'
import type { ProjectGuidelineTopic } from '@postdot/core'

import { MobileApiError, parseApiError } from './api'

/**
 * What a project is set to. The shared client type leaves these routes out,
 * so they are typed here as the server declares them.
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

export interface Guideline {
    readonly id: string
    readonly topic: ProjectGuidelineTopic
    readonly statement: string
    readonly channelIds: readonly string[] | null
    readonly revision: number
    readonly basis: string | null
    /** The posts it comes from; absent on older servers. */
    readonly origins?: readonly { readonly title: string; readonly at: number }[]
    readonly createdByName: string | null
    readonly updatedAt: number
}

export interface GuidelineInput {
    readonly topic: ProjectGuidelineTopic
    readonly statement: string
    /** Null for every channel. */
    readonly channelIds: readonly string[] | null
}

export interface ShareLink {
    readonly id: string
    readonly label: string
    readonly state: 'active' | 'revoked' | 'expired'
    readonly expiresAt: number | null
}

export type ShareLinkDays = 7 | 30 | 90 | null

interface PolicyAnswer {
    readonly policy: {
        readonly editorsCanRemovePublishedPosts: boolean
        readonly latePostLimitMinutes?: number | null
    }
    readonly permissions: { readonly canChangePolicy: boolean }
}

interface GuidelineRoutes {
    (args: { readonly guidelineId: string }): {
        patch(body: GuidelineInput & { readonly revision: number }): Promise<Answer<unknown>>
        delete(
            body: undefined,
            options: { readonly query: { readonly revision: number } }
        ): Promise<Answer<unknown>>
    }
    get(): Promise<
        Answer<{ readonly guidelines: readonly Guideline[]; readonly canManage: boolean }>
    >
    post(body: GuidelineInput): Promise<Answer<unknown>>
}

interface ShareLinkRoutes {
    (args: { readonly shareLinkId: string }): { delete(): Promise<Answer<unknown>> }
    get(): Promise<Answer<{ readonly links: readonly ShareLink[] }>>
    post(body: {
        readonly label: string
        readonly expiresInDays: ShareLinkDays
        readonly includeDrafts: boolean
    }): Promise<Answer<{ readonly url: string }>>
}

export interface VideoRetention {
    /** Null keeps every video. */
    readonly videoRetentionDays: number | null
    readonly defaultRetentionDays: number
}

export interface WorkspaceClient {
    readonly id: string
    readonly name: string
}

interface ProjectRoutes {
    readonly name: { put(body: { readonly name: string }): Promise<Answer<unknown>> }
    readonly client: {
        put(body: { readonly clientId: string | null }): Promise<Answer<unknown>>
    }
    readonly media: {
        readonly retention: {
            get(): Promise<Answer<VideoRetention>>
            put(body: {
                readonly videoRetentionDays: number | null
            }): Promise<Answer<VideoRetention>>
        }
    }
    patch(body: { readonly timeZone: string }): Promise<Answer<unknown>>
    readonly policy: {
        get(): Promise<Answer<PolicyAnswer>>
        put(body: {
            readonly editorsCanRemovePublishedPosts?: boolean
            readonly latePostLimitMinutes?: number | null
        }): Promise<Answer<unknown>>
    }
    readonly guidelines: GuidelineRoutes
    readonly 'share-links': ShareLinkRoutes
}

const project = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }) as unknown as ProjectRoutes

export interface ProjectSettings {
    readonly removal: { readonly allowed: boolean; readonly canChange: boolean }
    /** Minutes, or null to always publish; undefined on servers before 0.14. */
    readonly lateLimit: number | null | undefined
    readonly guidelines: readonly Guideline[]
    readonly canGuide: boolean
    /** Null for whoever may not share the project. */
    readonly links: readonly ShareLink[] | null
}

export async function readProjectSettings(
    client: PostdotClient,
    projectId: string
): Promise<ProjectSettings> {
    const routes = project(client, projectId)
    const [policy, guidelines, links] = await Promise.all([
        routes.policy.get().then(read),
        routes.guidelines.get().then(read),
        routes['share-links']
            .get()
            .then(answer => read(answer).links)
            .catch((caught: unknown) => {
                if (caught instanceof MobileApiError && caught.status === 403) return null
                throw caught
            }),
    ])
    return {
        lateLimit: policy.policy.latePostLimitMinutes,
        removal: {
            allowed: policy.policy.editorsCanRemovePublishedPosts,
            canChange: policy.permissions.canChangePolicy,
        },
        guidelines: guidelines.guidelines,
        canGuide: guidelines.canManage,
        links,
    }
}

export async function setTimeZone(client: PostdotClient, projectId: string, timeZone: string) {
    read(await project(client, projectId).patch({ timeZone }))
}

export async function setRemovalAllowed(
    client: PostdotClient,
    projectId: string,
    editorsCanRemovePublishedPosts: boolean
) {
    read(await project(client, projectId).policy.put({ editorsCanRemovePublishedPosts }))
}

export async function setLateLimit(
    client: PostdotClient,
    projectId: string,
    latePostLimitMinutes: number | null
) {
    read(await project(client, projectId).policy.put({ latePostLimitMinutes }))
}

export async function saveGuideline(
    client: PostdotClient,
    projectId: string,
    input: GuidelineInput,
    changed: Guideline | null
) {
    const { guidelines } = project(client, projectId)
    if (changed === null) read(await guidelines.post(input))
    else
        read(
            await guidelines({ guidelineId: changed.id }).patch({
                ...input,
                revision: changed.revision,
            })
        )
}

export async function deleteGuideline(
    client: PostdotClient,
    projectId: string,
    { id, revision }: Guideline
) {
    const { error, status } = await project(client, projectId)
        .guidelines({ guidelineId: id })
        .delete(undefined, { query: { revision } })
    if (error !== null) throw parseApiError(status, error)
}

/** Gives the address, which the server tells only once. */
export async function createShareLink(
    client: PostdotClient,
    projectId: string,
    input: Parameters<ShareLinkRoutes['post']>[0]
): Promise<string> {
    return read(await project(client, projectId)['share-links'].post(input)).url
}

export async function turnOffShareLink(client: PostdotClient, projectId: string, id: string) {
    const { error, status } = await project(client, projectId)
        ['share-links']({ shareLinkId: id })
        .delete()
    if (error !== null) throw parseApiError(status, error)
}

export async function renameProject(client: PostdotClient, projectId: string, name: string) {
    read(await project(client, projectId).name.put({ name }))
}

export async function listWorkspaceClients(client: PostdotClient, workspaceId: string) {
    const { clients } = client.api.workspaces({ workspaceId }) as unknown as {
        readonly clients: {
            get(): Promise<Answer<{ readonly clients: readonly WorkspaceClient[] }>>
        }
    }
    return read(await clients.get()).clients
}

/** A client only groups and filters projects: it opens nothing to anybody. */
export async function setProjectClient(
    client: PostdotClient,
    projectId: string,
    clientId: string | null
) {
    read(await project(client, projectId).client.put({ clientId }))
}

export async function readVideoRetention(client: PostdotClient, projectId: string) {
    return read(await project(client, projectId).media.retention.get())
}

export async function setVideoRetention(
    client: PostdotClient,
    projectId: string,
    videoRetentionDays: number | null
) {
    return read(await project(client, projectId).media.retention.put({ videoRetentionDays }))
}

export const RETENTION_MIN_DAYS = 1
export const RETENTION_MAX_DAYS = 3650

/** Days as somebody typed them, or null when the server would not take them. */
export function typedDays(typed: string): number | null {
    if (!/^\d+$/u.test(typed.trim())) return null
    const days = Number(typed)
    return days >= RETENTION_MIN_DAYS && days <= RETENTION_MAX_DAYS ? days : null
}
