export interface DashboardScope {
    readonly workspaceId: string | null
    readonly projectId: string | null
}

interface ProjectScope {
    readonly id: string
    readonly workspaceId: string | null
}

interface WorkspaceScope {
    readonly id: string
    readonly isDefault: boolean
}

export function readDashboardScope(userId: string): DashboardScope | undefined {
    try {
        const value: unknown = JSON.parse(localStorage.getItem(`postdot:scope:${userId}`) ?? 'null')
        if (value === null || typeof value !== 'object') return undefined
        if (!('workspaceId' in value) || !('projectId' in value)) return undefined
        if (typeof value.workspaceId !== 'string' && value.workspaceId !== null) return undefined
        if (typeof value.projectId !== 'string' && value.projectId !== null) return undefined
        return { workspaceId: value.workspaceId, projectId: value.projectId }
    } catch {
        return undefined
    }
}

export function rememberDashboardScope(userId: string, scope: DashboardScope) {
    try {
        localStorage.setItem(`postdot:scope:${userId}`, JSON.stringify(scope))
    } catch {
        // Navigation still works when browser storage is unavailable.
    }
}

/** Explicit links win; remembered identities are checked against current access. */
export function resolveDashboardScope({
    workspaceId,
    projectId,
    remembered,
    projects,
    workspaces,
}: {
    readonly workspaceId?: string
    readonly projectId?: string
    readonly remembered?: DashboardScope
    readonly projects: readonly ProjectScope[]
    readonly workspaces: readonly WorkspaceScope[]
}): DashboardScope {
    const explicitProject = projects.find(project => project.id === projectId)
    const defaultWorkspace = workspaces.find(workspace => workspace.isDefault)
    const firstWorkspaceWithProjects = workspaces.find(workspace =>
        projects.some(project => project.workspaceId === workspace.id)
    )
    const selectedWorkspace =
        workspaces.find(workspace => workspace.id === workspaceId) ??
        workspaces.find(workspace => workspace.id === explicitProject?.workspaceId) ??
        workspaces.find(workspace => workspace.id === remembered?.workspaceId) ??
        // An empty personal default must not hide the person's projects. Sign-in used to land
        // on that default and show a first-run guide over a workspace with no project in it,
        // even though the same person had one. Prefer the default only while it holds a
        // project; otherwise take the first workspace that does. A brand-new account has no
        // projects anywhere, so it keeps the default workspace and its first-run guide.
        (projects.some(project => project.workspaceId === defaultWorkspace?.id)
            ? defaultWorkspace
            : (firstWorkspaceWithProjects ?? defaultWorkspace)) ??
        workspaces[0]
    const selectedProject =
        projectId === 'none'
            ? undefined
            : projects.find(
                  project =>
                      project.workspaceId === selectedWorkspace?.id &&
                      project.id === (projectId ?? remembered?.projectId)
              )
    return {
        workspaceId: selectedWorkspace?.id ?? null,
        projectId: selectedProject?.id ?? null,
    }
}

export interface DashboardRootRedirectInput {
    readonly isDashboardIndex: boolean
    /** The `projectId` search param on the landing, when present. */
    readonly searchProjectId?: string
    /** The `workspaceId` search param on the landing, when present. */
    readonly searchWorkspaceId?: string
    readonly remembered?: DashboardScope
    /** The project `resolveDashboardScope` settled on, already access-checked. */
    readonly resolvedProjectId: string | null
    /** First project in the selected workspace, for the single-project landing. */
    readonly workspaceProjectId?: string
    readonly workspaceProjectCount: number
}

/**
 * Where a dashboard landing goes. Only a bare landing (no search params)
 * restores the last explicitly selected project, so a fresh tab round-trips
 * without overriding an explicit link: an explicit project embeds its own
 * redirect, `projectId=none` keeps the picker, and a workspace-only link
 * shows that workspace's home instead of resurrecting a remembered project.
 * A first-run user who never selected a project has nothing to restore and
 * also gets the home. The single-project shortcut still applies.
 */
export function resolveDashboardRootProjectId({
    isDashboardIndex,
    searchProjectId,
    searchWorkspaceId,
    remembered,
    resolvedProjectId,
    workspaceProjectId,
    workspaceProjectCount,
}: DashboardRootRedirectInput): string | null {
    if (!isDashboardIndex || searchProjectId === 'none') return null
    if (resolvedProjectId !== null && searchProjectId !== undefined) return resolvedProjectId
    if (
        resolvedProjectId !== null &&
        searchWorkspaceId === undefined &&
        remembered?.projectId === resolvedProjectId
    ) {
        return resolvedProjectId
    }
    if (workspaceProjectCount < 2) return workspaceProjectId ?? null
    return null
}

/**
 * The scope worth persisting after a render. A resolved project is an
 * explicit selection (the project switcher, a project row, or a project
 * URL) and is remembered. An explicit `projectId=none` choice is remembered
 * too, so switching workspace on a settings page survives a later bare
 * link. A no-project home or picker reached without that explicit choice
 * never overwrites the last selected project.
 */
export function resolveDashboardScopeToRemember({
    scope,
    explicitNoProject,
}: {
    readonly scope: DashboardScope
    readonly explicitNoProject: boolean
}): DashboardScope | null {
    if (scope.projectId !== null || explicitNoProject) return scope
    return null
}

/**
 * The scope that replaces a stale remembered one, or null when the
 * remembered project still resolves. A remembered project that is absent
 * from the visible list was archived or deleted (the list excludes archived
 * projects), so resolution already dropped it; overwriting the stored scope
 * with the resolved workspace and a null project stops later bare landings
 * from retrying it. A remembered project that still exists in another
 * workspace is kept: visiting that other workspace must not erase it.
 */
export function resolveStaleRememberedScope({
    remembered,
    projects,
    scope,
}: {
    readonly remembered?: DashboardScope
    readonly projects: readonly ProjectScope[]
    readonly scope: DashboardScope
}): DashboardScope | null {
    if (remembered?.projectId == null) return null
    if (projects.some(project => project.id === remembered.projectId)) return null
    return { workspaceId: scope.workspaceId, projectId: null }
}
