/**
 * Route loaders import this module and loaders run in the application entry, so the
 * authenticated client loads on demand here instead of riding in the entry bundle.
 */
export async function loadProjectShell(projectId: string) {
    const { api } = await import('./api')
    const [channels, connections, membership] = await Promise.all([
        api.listChannels(projectId),
        api.listPublisherConnections(projectId),
        api.getProjectMembership(projectId),
    ])
    return { channels, connections, membership }
}
