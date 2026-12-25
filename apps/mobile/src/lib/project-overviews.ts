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
    readonly imageUrl?: string | null
    readonly hue?: number | null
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
        workspaces: places,
        clients: clients.flat(),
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

const clientOf = (project: Project) =>
    (project as { readonly clientId?: string | null }).clientId ?? null

/** The projects of one client, by workspace, in the order the server gives. Empty places are left out. */
export function projectsByWorkspace(
    projects: readonly Project[],
    workspaces: readonly NamedPlace[],
    clientId: string
): readonly { readonly place: NamedPlace | null; readonly projects: readonly Project[] }[] {
    const shown = projects.filter(project => {
        return clientId === EVERY_CLIENT || (clientOf(project) ?? NO_CLIENT) === clientId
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

/**
 * The projects as the menu of the top bar shows them: under their workspace when there are several,
 * under their client when the workspace has some, and in one list otherwise.
 */
export function projectMenuGroups(
    projects: readonly Project[],
    home: Pick<ProjectsHome, 'workspaces' | 'clients'> | null,
    noClient: string
): readonly {
    readonly id: string
    readonly title: string | null
    readonly projects: readonly Project[]
}[] {
    if (home === null) return [{ id: 'all', title: null, projects }]
    const places = projectsByWorkspace(projects, home.workspaces, EVERY_CLIENT)
    if (places.length > 1)
        return places.map(({ place, projects: found }) => ({
            id: `place-${place?.id ?? 'guest'}`,
            title: place?.name ?? null,
            projects: found,
        }))
    const owned = home.clients
        .map(client => ({
            id: `client-${client.id}`,
            title: client.name as string | null,
            projects: projects.filter(project => clientOf(project) === client.id),
        }))
        .filter(group => group.projects.length > 0)
    if (owned.length === 0) return [{ id: 'all', title: null, projects }]
    const known = new Set(owned.flatMap(group => group.projects.map(({ id }) => id)))
    const rest = projects.filter(({ id }) => !known.has(id))
    return rest.length === 0
        ? owned
        : [...owned, { id: 'client-none', title: noClient, projects: rest }]
}
