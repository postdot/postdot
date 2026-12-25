import type { PostdotClient, Project } from '@postdot/client'

import { readOptions, unwrap, type TreatyLikeResult } from './api'

/** What one project says of itself on the page of all projects. */
export interface ProjectOverview {
    readonly projectId: string
    readonly timeZone: string
    readonly nextScheduled: {
        readonly title: string | null
        readonly channelName: string
        readonly scheduledAt: number
    } | null
    readonly lastPublished: { readonly publishedAt: number } | null
    readonly failedCount: number
    readonly uncertainCount: number
    readonly needsReviewCount: number
    readonly pendingApprovalsCount: number
    readonly reconnectChannelCount: number
    readonly publishedLast7DaysCount: number
}

type Answer<T> = Promise<TreatyLikeResult<T>>

// The app's client types leave these routes out; Studio uses them under the same names.
interface HomeRoutes {
    readonly 'project-overviews': {
        get(options: object): Answer<{ readonly projects: readonly ProjectOverview[] }>
    }
    readonly workspaces: ((at: { readonly workspaceId: string }) => {
        readonly clients: {
            get(options: object): Answer<{ readonly clients: readonly NamedPlace[] }>
        }
    }) & { get(options: object): Answer<{ readonly workspaces: readonly NamedPlace[] }> }
    readonly projects: {
        post(input: object): Answer<{ readonly project: { readonly id: string } }>
    }
}

const routes = (client: PostdotClient) => client.api as unknown as HomeRoutes

export interface NamedPlace {
    readonly id: string
    readonly name: string
}

export interface ProjectsHome {
    readonly overviews: ReadonlyMap<string, ProjectOverview>
    /** The workspaces this account sees, and the clients of each. */
    readonly workspaces: readonly NamedPlace[]
    readonly clients: readonly NamedPlace[]
}

export async function readProjectsHome(
    client: PostdotClient,
    signal: AbortSignal
): Promise<ProjectsHome> {
    const options = readOptions(signal)
    const [overviews, workspaces] = await Promise.all([
        routes(client)['project-overviews'].get(options),
        routes(client).workspaces.get({ query: { includeArchived: false }, ...options }),
    ])
    const places = unwrap(workspaces).workspaces
    // Clients only narrow the list: a workspace that keeps them to itself hides nothing else.
    const clients = await Promise.all(
        places.map(({ id: workspaceId }) =>
            routes(client)
                .workspaces({ workspaceId })
                .clients.get(options)
                .then(result => unwrap(result).clients)
                .catch((): readonly NamedPlace[] => [])
        )
    )
    return {
        overviews: new Map(
            unwrap(overviews).projects.map(overview => [overview.projectId, overview])
        ),
        workspaces: places.map(({ id, name }) => ({ id, name })),
        clients: clients.flat().map(({ id, name }) => ({ id, name })),
    }
}

export async function createProject(
    client: PostdotClient,
    input: { readonly name: string; readonly timeZone: string; readonly workspaceId?: string }
): Promise<string> {
    return unwrap(await routes(client).projects.post(input)).project.id
}

/** What a project waits for somebody to do, all kinds together. */
export function attentionCount(overview: ProjectOverview): number {
    return (
        overview.failedCount +
        overview.uncertainCount +
        overview.needsReviewCount +
        overview.pendingApprovalsCount +
        overview.reconnectChannelCount
    )
}

export const EVERY_CLIENT = 'every'
export const NO_CLIENT = 'none'

/** The projects of one client, by workspace, in the order the server gives. Empty places are left out. */
export function projectsByWorkspace(
    projects: readonly Project[],
    workspaces: readonly NamedPlace[],
    clientId: string
): readonly { readonly place: NamedPlace | null; readonly projects: readonly Project[] }[] {
    const shown = projects.filter(project => {
        const own = (project as { readonly clientId?: string | null }).clientId ?? null
        return clientId === EVERY_CLIENT || (own ?? NO_CLIENT) === clientId
    })
    const known = new Set(workspaces.map(({ id }) => id))
    const groups = [
        ...workspaces.map(place => ({
            place,
            projects: shown.filter(({ workspaceId }) => workspaceId === place.id),
        })),
        // Shared with this account from a workspace it does not belong to.
        { place: null, projects: shown.filter(({ workspaceId }) => !known.has(workspaceId ?? '')) },
    ]
    return groups.filter(group => group.projects.length > 0)
}
