import { afterPageLoad } from '@postdot/browser-errors/recovery'
import { Button } from '@postdot/ui/components/button'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { useQuery } from '@tanstack/react-query'
import {
    createFileRoute,
    Link,
    Outlet,
    redirect,
    useMatches,
    useNavigate,
    useRouter,
} from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'

import { AgentConnectProvider } from '@/components/agent-connect'
import { AppToaster } from '@/components/app-toaster'
import { AssistantWorkspaceProvider } from '@/components/assistant-workspace-context'
import { DashboardPageHeader } from '@/components/dashboard-page-header'
import { DashboardShell } from '@/components/dashboard-shell'
import { EmptyState } from '@/components/empty-state'
import { GettingStartedProvider } from '@/components/first-run-checklist'
import { ChannelAvatar, ResourceAvatar } from '@/components/identity-visuals'
import { PageColumn } from '@/components/page-column'
import { ProjectCreationDialog } from '@/components/project-creation-dialog'
import { api, type Project, type ProjectListItem } from '@/lib/api'
import { formatApiError } from '@/lib/api-error'
import { authApi } from '@/lib/auth-api'
import { sessionRead, signInRedirect } from '@/lib/auth-required'
import type { ChannelIdentityPeer } from '@/lib/channel-identity'
import { ChannelIdentityProvider } from '@/lib/channel-identity-context'
import {
    DashboardGlobalProvider,
    useDashboardGlobal,
    type DashboardGlobalContextValue,
} from '@/lib/dashboard-context'
import {
    rememberDashboardScope,
    resolveDashboardScope,
    resolveDashboardScopeToRemember,
} from '@/lib/dashboard-scope'
import { detectDefaultProjectTimeZone } from '@/lib/date-time'
import { isDotsPath } from '@/lib/dots'
import { panelIsFor } from '@/lib/extension-panel'
import { isChecklistVisible, onboardingChecklistQueryKey } from '@/lib/first-run-checklist'
import { useLanguage } from '@/lib/i18n'
import { sharePath } from '@/lib/incoming-share'
import { formatMessageNumber } from '@/lib/message-number'
import { ProjectRealtimeProvider, subscribeProjectsChanged } from '@/lib/project-realtime'
import { shareEventsFor } from '@/lib/shared-event-source'
import { studioRelease } from '@/lib/studio-release'
import { useActionError } from '@/lib/use-action-error'
import * as m from '@/paraglide/messages.js'

// Loaded only when the multi-project landing or the first-run guide renders,
// so the authenticated shell stays lean for single-project users.
const AllProjectsHome = lazy(() =>
    import('@/components/all-projects-home').then(module => ({ default: module.AllProjectsHome }))
)
const FirstRunChecklist = lazy(() =>
    import('@/components/first-run-checklist').then(module => ({
        default: module.FirstRunChecklist,
    }))
)

export interface DashboardSearch {
    projectId?: string
    workspaceId?: string
}

export const Route = createFileRoute('/dashboard')({
    validateSearch: (search: Record<string, unknown>): DashboardSearch => {
        const validated: DashboardSearch = {}
        if (typeof search.projectId === 'string' && search.projectId.length > 0) {
            validated.projectId = search.projectId
        }
        if (typeof search.workspaceId === 'string' && search.workspaceId.length > 0) {
            validated.workspaceId = search.workspaceId
        }
        return validated
    },
    loaderDeps: ({ search }) => ({
        projectId: search.projectId,
        workspaceId: search.workspaceId,
    }),
    loader: async ({ location, deps }) => {
        // Loaders run in the application entry, so the authenticated client loads on demand;
        // the session read (plain fetch) starts first so it overlaps that load.
        const sessionPromise = authApi.getSession()
        const [{ api: authenticatedApi }, scopeReaders] = await Promise.all([
            import('@/lib/api'),
            import('@/lib/dashboard-scope'),
        ])
        const {
            readDashboardScope,
            rememberDashboardScope,
            resolveDashboardRootProjectId,
            resolveDashboardScope,
            resolveStaleRememberedScope,
        } = scopeReaders
        // Session and instance access are independent reads: asking for them one after the other
        // put two round trips before any dashboard data on a 4G phone. Either read answering 401
        // means the session ended, which lands on sign-in rather than on the error boundary.
        const [session, instanceAccess] = await Promise.all([
            sessionRead(sessionPromise),
            sessionRead(authenticatedApi.getInstanceAccess()),
        ])
        if (session === null || instanceAccess === null) throw signInRedirect(location)
        // Loaded again, the page is refused by its own headers, before anything of it is shown.
        if (!(await panelIsFor(session.user.id))) {
            window.location.reload()
            await new Promise(() => {})
        }
        // The API refuses Studio calls until a required two-factor setup is done, so the lists
        // below still wait for this answer; only the two reads above run together.
        if (instanceAccess.twoFactorSetupRequired) {
            throw redirect({ to: '/two-factor-setup' })
        }
        const dashboardLists = await sessionRead(
            Promise.all([
                authenticatedApi.listProjects(),
                authenticatedApi.listCategories({ includeArchived: true }),
                authenticatedApi.listWorkspaces(),
            ])
        )
        if (dashboardLists === null) throw signInRedirect(location)
        const [{ projects }, { categories }, workspaceResponse] = dashboardLists
        const { workspaces, canCreateWorkspace } = workspaceResponse
        const remembered = readDashboardScope(session.user.id)
        const scope = resolveDashboardScope({
            ...deps,
            remembered,
            projects,
            workspaces,
        })
        const staleScope = resolveStaleRememberedScope({ remembered, projects, scope })
        if (staleScope !== null) rememberDashboardScope(session.user.id, staleScope)
        const returnToScope = () =>
            scope.projectId === null
                ? redirect({
                      to: '/dashboard',
                      search: {
                          workspaceId: scope.workspaceId ?? undefined,
                          projectId: 'none',
                      },
                      replace: true,
                  })
                : redirect({
                      to: '/dashboard/projects/$projectId/overview',
                      params: { projectId: scope.projectId },
                      replace: true,
                  })
        const { installationSettings } = await import('@/lib/installation-settings')
        if (
            isInstanceAdminSettingsPath(location.pathname, installationSettings) &&
            !instanceAccess.isAdmin
        ) {
            throw returnToScope()
        }
        if (isWorkspaceSettingsPath(location.pathname)) {
            const requestedWorkspaceId = scope.workspaceId
            const requestedWorkspace = workspaces.find(
                workspace => workspace.id === requestedWorkspaceId
            )
            if (
                requestedWorkspace === undefined ||
                (requestedWorkspace.role !== 'owner' && requestedWorkspace.role !== 'admin')
            ) {
                throw returnToScope()
            }
        }
        const isDashboardIndex =
            location.pathname === '/dashboard' || location.pathname === '/dashboard/'
        const isGlobalContextPath =
            isSettingsPath(location.pathname) ||
            isPreferencesPath(location.pathname) ||
            location.pathname === '/dashboard/channels' ||
            location.pathname === '/dashboard/workspace/channels' ||
            isWorkspacePerformancePath(location.pathname)
        if (
            isGlobalContextPath &&
            (deps.workspaceId === undefined || deps.projectId === undefined)
        ) {
            const search = new URLSearchParams(location.searchStr)
            if (deps.workspaceId === undefined && scope.workspaceId !== null)
                search.set('workspaceId', scope.workspaceId)
            if (deps.projectId === undefined) search.set('projectId', scope.projectId ?? 'none')
            if (search.toString() !== new URLSearchParams(location.searchStr).toString()) {
                const hash = location.hash ? `#${location.hash}` : ''
                throw redirect({ href: `${location.pathname}?${search}${hash}`, replace: true })
            }
        }
        const workspaceProjects =
            scope.workspaceId === null
                ? projects
                : projects.filter(project => project.workspaceId === scope.workspaceId)
        // A bare landing restores the last selected project (in any tab);
        // this shell renders only when no valid last project remains.
        const lastProjectId = resolveDashboardRootProjectId({
            isDashboardIndex,
            searchProjectId: deps.projectId,
            searchWorkspaceId: deps.workspaceId,
            remembered,
            resolvedProjectId: scope.projectId,
            workspaceProjectId: workspaceProjects[0]?.id,
            workspaceProjectCount: workspaceProjects.length,
        })
        // In the extension the Assistant needs a project from the start: without a last one, the
        // server names one the person approved for it.
        const approvedId = new URLSearchParams(location.searchStr).get('extensionProject')
        const rootProjectId =
            lastProjectId ??
            (isDashboardIndex ? (projects.find(({ id }) => id === approvedId)?.id ?? null) : null)
        if (rootProjectId !== null) {
            throw redirect({
                to: '/dashboard/projects/$projectId/overview',
                params: { projectId: rootProjectId },
                replace: true,
            })
        }

        return {
            canCreateWorkspace,
            categories,
            enabledLabsFeatures: instanceAccess.enabledLabsFeatures,
            errorReportingDsn: instanceAccess.errorReportingDsn,
            isInstanceAdmin: instanceAccess.isAdmin,
            session,
            projects,
            workspaces,
            scope,
        }
    },
    component: DashboardPage,
})

function DashboardPage() {
    const { session } = Route.useLoaderData()
    // Before any child opens a stream.
    shareEventsFor(session.user.id)
    return <DashboardSession key={session.user.id} />
}

function DashboardSession() {
    const navigate = useNavigate()
    const router = useRouter()
    useEffect(() => subscribeProjectsChanged(() => void router.invalidate()), [router])
    // Keep the shell around the presented child until navigation commits.
    const pathname = useMatches({ select: matches => matches.at(-1)?.pathname ?? '/dashboard' })
    useLanguage()
    const initialData = Route.useLoaderData()
    const routeSearch = Route.useSearch()
    const [projects, setProjects] = useState<ProjectListItem[]>(initialData.projects)
    const [workspaces, setWorkspaces] = useState(initialData.workspaces)
    const categories = initialData.categories
    const [projectName, setProjectName] = useState('')
    const [projectTimeZone, setProjectTimeZone] = useState(detectDefaultProjectTimeZone)
    const [workspaceName, setWorkspaceName] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useActionError()
    const routeProjectId = pathname.match(/^\/dashboard\/projects\/([^/]+)/)?.[1]
    const routeProject = projects.find(project => project.id === routeProjectId)
    const scope = resolveDashboardScope({
        workspaceId: routeProject?.workspaceId ?? routeSearch.workspaceId,
        projectId: routeProject?.id ?? routeSearch.projectId,
        remembered: initialData.scope,
        projects,
        workspaces,
    })
    const selectedWorkspaceId = scope.workspaceId
    const reportingDsn = initialData.errorReportingDsn
    useEffect(() => {
        if (!reportingDsn) return

        let cancelled = false
        let stop: (() => void) | undefined
        const cancel = afterPageLoad(() => {
            void import('@postdot/browser-errors/reporter')
                .then(({ startBrowserErrorReporter }) => {
                    if (cancelled) return
                    stop = startBrowserErrorReporter({
                        dsn: reportingDsn,
                        surface: 'studio',
                        release: studioRelease.revision ?? undefined,
                        isCurrent: async () =>
                            (await api.getInstanceAccess()).errorReportingDsn === reportingDsn,
                    })
                })
                .catch(() => {})
        })
        return () => {
            cancelled = true
            cancel()
            stop?.()
        }
    }, [reportingDsn])

    const explicitNoProject = routeProjectId === undefined && routeSearch.projectId === 'none'
    useEffect(() => {
        // A picker or home visit without a project never overwrites the last
        // selected project, but an explicit `projectId=none` choice does:
        // switching workspace on a settings page must survive a bare link.
        const scopeToRemember = resolveDashboardScopeToRemember({
            scope,
            explicitNoProject,
        })
        if (scopeToRemember === null) return
        rememberDashboardScope(initialData.session.user.id, scopeToRemember)
    }, [explicitNoProject, initialData.session.user.id, scope.projectId, scope.workspaceId])

    useEffect(() => {
        setProjects(initialData.projects)
    }, [initialData.projects])

    useEffect(() => {
        setWorkspaces(initialData.workspaces)
    }, [initialData.workspaces])

    async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (projectName.trim() === '') return

        await runAction(async () => {
            const response = await api.createProject(
                projectName,
                projectTimeZone,
                selectedWorkspaceId ?? undefined
            )
            setProjects(current => [...current, { ...response.project, upcomingScheduledCount: 0 }])
            setProjectName('')
            setProjectTimeZone(detectDefaultProjectTimeZone())
            await navigate({
                to: '/dashboard/projects/$projectId/overview',
                params: { projectId: response.project.id },
            })
        })
    }

    async function handleCreateWorkspace(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!initialData.canCreateWorkspace || workspaceName.trim() === '') return

        await runAction(async () => {
            const response = await api.createWorkspace(workspaceName.trim())
            setWorkspaces(current => [...current, response.workspace])
            setWorkspaceName('')
            await navigate({
                to: '/dashboard',
                search: { workspaceId: response.workspace.id },
            })
        })
    }

    async function handleProjectChange(projectId: string | null) {
        setError(null)
        if (projectId === null) {
            await navigate({
                to: '/dashboard',
                search: {
                    projectId: 'none',
                    workspaceId: selectedWorkspaceId ?? undefined,
                },
            })
            return
        }

        await navigate({
            to: '/dashboard/projects/$projectId/overview',
            params: { projectId },
        })
    }

    async function handleWorkspaceChange(workspaceId: string) {
        setError(null)
        if (pathname.endsWith('/channels')) {
            await navigate({
                to: '/dashboard/channels',
                search: { workspaceId, projectId: 'none', scope: 'workspace' },
            })
            return
        }
        if (
            isSettingsPath(pathname) ||
            isPreferencesPath(pathname) ||
            isWorkspacePerformancePath(pathname)
        ) {
            await navigate({
                to: '.',
                search: previous => ({ ...previous, workspaceId, projectId: 'none' }),
            })
            return
        }

        const firstProject = projects.find(project => project.workspaceId === workspaceId)
        if (firstProject !== undefined) {
            await navigate({
                to: '/dashboard/projects/$projectId/overview',
                params: { projectId: firstProject.id },
            })
            return
        }

        await navigate({ to: '/dashboard', search: { workspaceId, projectId: 'none' } })
    }

    async function handleProjectCategoryChange(projectId: string, categoryId: string | null) {
        await runAction(async () => {
            const project = await api.setProjectPrimaryCategory(projectId, categoryId)
            setProjects(current =>
                current.map(candidate =>
                    candidate.id === project.id
                        ? {
                              ...project,
                              upcomingScheduledCount: candidate.upcomingScheduledCount,
                          }
                        : candidate
                )
            )
        })
    }

    async function handleSignOut() {
        await runAction(async () => {
            await api.signOut()
            await navigate({ to: '/login', search: { continue: undefined } })
        })
    }

    async function runAction(action: () => Promise<void>) {
        setError(null)
        setPending(true)
        try {
            await action()
        } catch (caughtError) {
            setError(errorMessage(caughtError))
        } finally {
            setPending(false)
        }
    }

    const value: DashboardGlobalContextValue = {
        canCreateWorkspace: initialData.canCreateWorkspace,
        categories,
        enabledLabsFeatures: initialData.enabledLabsFeatures,
        error,
        isInstanceAdmin: initialData.isInstanceAdmin,
        onCreateProject: event => void handleCreateProject(event),
        onCreateWorkspace: event => void handleCreateWorkspace(event),
        onProjectChange: projectId => void handleProjectChange(projectId),
        onProjectCategoryChange: (projectId, categoryId) =>
            void handleProjectCategoryChange(projectId, categoryId),
        onProjectNameChange: setProjectName,
        onProjectTimeZoneChange: setProjectTimeZone,
        onWorkspaceChange: workspaceId => void handleWorkspaceChange(workspaceId),
        onWorkspaceNameChange: setWorkspaceName,
        onSignOut: () => void handleSignOut(),
        pending,
        projectName,
        projectTimeZone,
        workspaceName,
        projects,
        selectedWorkspaceId,
        session: initialData.session,
        workspaces,
    }

    const isPreferences = isPreferencesPath(pathname)
    const isGlobalContextPath =
        isSettingsPath(pathname) ||
        isPreferences ||
        pathname === '/dashboard/channels' ||
        isWorkspacePerformancePath(pathname)
    const settingsProjectId = isGlobalContextPath ? readProjectContextId(routeSearch) : undefined
    const selectedSettingsProject = isGlobalContextPath
        ? (projects.find(
              project =>
                  project.id === settingsProjectId && project.workspaceId === selectedWorkspaceId
          ) ?? null)
        : null

    return (
        <DashboardGlobalProvider value={value}>
            <AssistantWorkspaceProvider userId={initialData.session.user.id}>
                <AppToaster />
                {/* Above every shell variant so an in-flight connection and its
                    minted key survive navigation between dashboard sections. */}
                <AgentConnectProvider>
                    {/* Above every shell variant for the same reason: the
                        guide popover's open state survives shell swaps. */}
                    <GettingStartedProvider>
                        {isSettingsPath(pathname) ||
                        pathname === '/dashboard/channels' ||
                        pathname === sharePath ||
                        isWorkspacePerformancePath(pathname) ? (
                            <GlobalSettingsShell
                                global={value}
                                selectedProject={selectedSettingsProject}
                            />
                        ) : isPreferences ? (
                            <GlobalSettingsShell
                                global={value}
                                selectedProject={selectedSettingsProject}
                            />
                        ) : isDotsPath(pathname) ? (
                            // A dot belongs to the person: the project stays the one they left.
                            <GlobalSettingsShell
                                global={value}
                                selectedProject={
                                    projects.find(({ id }) => id === scope.projectId) ?? null
                                }
                            />
                        ) : pathname === '/dashboard' || pathname === '/dashboard/' ? (
                            projects.length === 0 ? (
                                <EmptyProjectShell global={value} />
                            ) : (
                                <ProjectSelectionShell />
                            )
                        ) : (
                            <Outlet />
                        )}
                    </GettingStartedProvider>
                </AgentConnectProvider>
            </AssistantWorkspaceProvider>
        </DashboardGlobalProvider>
    )
}

function isWorkspacePerformancePath(pathname: string) {
    return pathname === '/dashboard/workspace/performance'
}

function isSettingsPath(pathname: string) {
    return pathname === '/dashboard/settings' || pathname.startsWith('/dashboard/settings/')
}

function isInstanceAdminSettingsPath(
    pathname: string,
    installationSettings: readonly { readonly path: string }[]
) {
    return (
        pathname.replace(/\/$/, '') === '/dashboard/settings' ||
        installationSettings.some(page => page.path === pathname.replace(/\/$/, '')) ||
        pathname.startsWith('/dashboard/settings/access') ||
        pathname.startsWith('/dashboard/settings/provider-applications') ||
        pathname.startsWith('/dashboard/settings/diagnostics')
    )
}

function isWorkspaceSettingsPath(pathname: string) {
    return pathname.startsWith('/dashboard/settings/workspace')
}

function isPreferencesPath(pathname: string) {
    return pathname === '/dashboard/preferences' || pathname.startsWith('/dashboard/preferences/')
}

function readProjectContextId(search: unknown) {
    return readSearchString(search, 'projectId')
}

function readSearchString(search: unknown, key: string) {
    if (typeof search !== 'object' || search === null) return undefined

    const value = Reflect.get(search, key)
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

function GlobalSettingsShell({
    global,
    selectedProject,
}: {
    readonly global: DashboardGlobalContextValue
    readonly selectedProject: Project | null
}) {
    return (
        <ProjectRealtimeProvider projectId={null}>
            <DashboardShell
                channels={[]}
                error={global.error}
                onCreateProject={global.onCreateProject}
                onProjectChange={global.onProjectChange}
                onProjectNameChange={global.onProjectNameChange}
                onSignOut={global.onSignOut}
                pending={global.pending}
                projectName={global.projectName}
                projects={global.projects}
                publisherConnections={[]}
                projectRole={null}
                selectedProject={selectedProject}
                session={global.session}>
                <Outlet />
            </DashboardShell>
        </ProjectRealtimeProvider>
    )
}

function EmptyProjectShell({ global }: { readonly global: DashboardGlobalContextValue }) {
    return (
        <ProjectRealtimeProvider projectId={null}>
            <EmptyProjectContent global={global} />
        </ProjectRealtimeProvider>
    )
}

function EmptyProjectContent({ global }: { readonly global: DashboardGlobalContextValue }) {
    const [createProjectOpen, setCreateProjectOpen] = useState(false)
    const createProjectTriggerRef = useRef<HTMLButtonElement>(null)
    const checklistQuery = useQuery({
        queryKey: onboardingChecklistQueryKey(global.selectedWorkspaceId),
        queryFn: () => api.getOnboardingChecklist(global.selectedWorkspaceId),
        // One read shared by the card, the launcher and the pill, with a
        // short stale window; the launcher invalidates on navigation and
        // open so steps done elsewhere count without a reload
        // (onboarding-17/18).
        staleTime: 30_000,
    })
    // The empty state shows only once the checklist state is settled and
    // says the guide is not showing; while it loads, neither block renders
    // so the two never stack.
    const checklistSettled = checklistQuery.data !== undefined || checklistQuery.isError
    const checklistShown =
        checklistQuery.data !== undefined && isChecklistVisible(checklistQuery.data)

    return (
        <DashboardShell
            channels={[]}
            error={global.error}
            onCreateProject={global.onCreateProject}
            onProjectChange={global.onProjectChange}
            onProjectNameChange={global.onProjectNameChange}
            onSignOut={global.onSignOut}
            pending={global.pending}
            projectName={global.projectName}
            projects={global.projects}
            publisherConnections={[]}
            projectRole={null}
            selectedProject={null}
            session={global.session}>
            <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
                <div className="w-full">
                    <DashboardPageHeader
                        column="management"
                        action={
                            <Button
                                onClick={() => setCreateProjectOpen(true)}
                                ref={createProjectTriggerRef}
                                type="button">
                                <AddIcon aria-hidden="true" />
                                {m.nav_create_project()}
                            </Button>
                        }
                        title={m.nav_projects()}
                    />
                    <PageColumn variant="management">
                        <Suspense fallback={null}>
                            {/* No checklist create button: the page header already
                                carries the one create action for this page. */}
                            <FirstRunChecklist
                                state={checklistQuery.data}
                                workspaceId={global.selectedWorkspaceId}
                            />
                        </Suspense>
                        {checklistShown || !checklistSettled ? null : (
                            <EmptyState
                                description={m.overview_create_first_project_description()}
                                illustration="data"
                                title={m.overview_no_projects()}
                            />
                        )}
                    </PageColumn>
                    <ProjectCreationDialog
                        finalFocusRef={createProjectTriggerRef}
                        id="empty-state-new-project"
                        name={global.projectName}
                        onNameChange={global.onProjectNameChange}
                        onOpenChange={open => {
                            setCreateProjectOpen(open)
                            if (!open) {
                                global.onProjectNameChange('')
                                global.onProjectTimeZoneChange(detectDefaultProjectTimeZone())
                            }
                        }}
                        onSubmit={global.onCreateProject}
                        onTimeZoneChange={global.onProjectTimeZoneChange}
                        open={createProjectOpen}
                        pending={global.pending}
                        timeZone={global.projectTimeZone}
                    />
                </div>
            </main>
        </DashboardShell>
    )
}

function ProjectDirectoryList({
    projects,
}: {
    projects: ReadonlyArray<{
        id: string
        name: string
        workspaceId: string | null
        upcomingScheduledCount: number
        imageUrl?: string | null
    }>
}) {
    const workspaceIds = useMemo(
        () =>
            [
                ...new Set(
                    projects
                        .map(project => project.workspaceId)
                        .filter((id): id is string => id !== null)
                ),
            ].sort(),
        [projects]
    )
    const { data: channelsByProjectId } = useQuery({
        queryKey: ['project-directory-channels', ...workspaceIds],
        enabled: workspaceIds.length > 0,
        queryFn: async () => {
            const responses = await Promise.all(
                workspaceIds.map(workspaceId =>
                    api
                        .listWorkspaceChannels(workspaceId, false)
                        .catch(() => ({ channels: [], projects: [] }))
                )
            )
            const byProject = new Map<string, ChannelIdentityPeer[]>()
            for (const response of responses) {
                for (const channel of response.channels) {
                    if (channel.state !== 'active') continue
                    for (const usage of channel.usages) {
                        if (usage.state !== 'active') continue
                        const list = byProject.get(usage.projectId) ?? []
                        list.push({
                            id: channel.id,
                            name: channel.name,
                            profileId: channel.profileId,
                            createdAt: channel.createdAt,
                        })
                        byProject.set(usage.projectId, list)
                    }
                }
            }
            return byProject
        },
    })

    if (projects.length === 0) {
        return (
            <PageColumn variant="management">
                <EmptyState
                    className="w-full"
                    description={m.overview_create_first_project_description()}
                    illustration="data"
                    layout="default"
                    title={m.overview_no_projects()}
                />
            </PageColumn>
        )
    }

    return (
        <PageColumn className="grid gap-2" variant="management">
            {projects.map(project => {
                const projectChannels = channelsByProjectId?.get(project.id) ?? []
                const visibleChannels = projectChannels.slice(0, 5)
                const hiddenChannelCount = projectChannels.length - visibleChannels.length
                const scheduledText =
                    project.upcomingScheduledCount > 0
                        ? m.common_scheduled_count({
                              count: project.upcomingScheduledCount,
                          })
                        : m.queue_no_scheduled_title()
                return (
                    <Link
                        className="group flex items-center justify-between gap-4 rounded-lg border border-border bg-surface-raised px-4 py-3 transition-colors hover:bg-surface-hover"
                        key={project.id}
                        params={{ projectId: project.id }}
                        to="/dashboard/projects/$projectId/overview">
                        <span className="flex min-w-0 items-center gap-3">
                            <ResourceAvatar
                                imageUrl={project.imageUrl}
                                kind="project"
                                name={project.name}
                                seed={project.id}
                                size="lg"
                            />
                            <span className="min-w-0">
                                <span className="block truncate text-sm font-medium">
                                    {project.name}
                                </span>
                                <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                    {visibleChannels.length > 0 ? (
                                        <ChannelIdentityProvider channels={projectChannels}>
                                            <span
                                                className="flex items-center gap-1"
                                                data-project-channels="">
                                                {visibleChannels.map(channel => (
                                                    <ChannelAvatar
                                                        channel={channel}
                                                        key={channel.id}
                                                        size="sm"
                                                    />
                                                ))}
                                                {hiddenChannelCount > 0 ? (
                                                    <span className="ps-1 text-xs font-medium text-muted-foreground tabular-nums">
                                                        +{formatMessageNumber(hiddenChannelCount)}
                                                    </span>
                                                ) : null}
                                            </span>
                                        </ChannelIdentityProvider>
                                    ) : channelsByProjectId !== undefined ? (
                                        <span>{m.nav_no_channels()}</span>
                                    ) : null}
                                    {visibleChannels.length > 0 ? (
                                        <span className="tabular-nums">{scheduledText}</span>
                                    ) : null}
                                </span>
                            </span>
                        </span>
                        <AltArrowRightIcon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
                        />
                    </Link>
                )
            })}
        </PageColumn>
    )
}

function ProjectSelectionShell() {
    return (
        <ProjectRealtimeProvider projectId={null}>
            <ProjectSelectionContent />
        </ProjectRealtimeProvider>
    )
}

function ProjectSelectionContent() {
    const global = useDashboardGlobal()
    const [createProjectOpen, setCreateProjectOpen] = useState(false)
    const createProjectTriggerRef = useRef<HTMLButtonElement>(null)
    const projects =
        global.selectedWorkspaceId === null
            ? global.projects
            : global.projects.filter(project => project.workspaceId === global.selectedWorkspaceId)
    // Every entry that reaches this shell (a bare landing with nothing to
    // restore, a workspace link, or the explicit projectId=none the links
    // back to the project list send) keeps one heading and one list width
    // at any project count, so the guide card and the project list line
    // up whether the workspace holds one project or several
    // (onboarding-02/14): a lone project fills the column instead of
    // sitting in a half-width card under a full-width guide. A bare
    // landing with a valid last project never reaches here: the loader
    // redirects it above.
    const checklistQuery = useQuery({
        queryKey: onboardingChecklistQueryKey(global.selectedWorkspaceId),
        queryFn: () => api.getOnboardingChecklist(global.selectedWorkspaceId),
        // One read shared by the card, the launcher and the pill, with a
        // short stale window; the launcher invalidates on navigation and
        // open so steps done elsewhere count without a reload
        // (onboarding-17/18).
        staleTime: 30_000,
    })
    // With no projects in this workspace the guide is the page's primary
    // content; the directory's own empty state must not stack under it.
    const checklistSettled = checklistQuery.data !== undefined || checklistQuery.isError
    const checklistShown =
        checklistQuery.data !== undefined && isChecklistVisible(checklistQuery.data)

    return (
        <DashboardShell
            channels={[]}
            error={global.error}
            onCreateProject={global.onCreateProject}
            onProjectChange={global.onProjectChange}
            onProjectNameChange={global.onProjectNameChange}
            onSignOut={global.onSignOut}
            pending={global.pending}
            projectName={global.projectName}
            projects={global.projects}
            publisherConnections={[]}
            projectRole={null}
            selectedProject={null}
            session={global.session}>
            <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
                <div className="w-full">
                    <DashboardPageHeader
                        column="management"
                        action={
                            <Button
                                onClick={() => setCreateProjectOpen(true)}
                                ref={createProjectTriggerRef}
                                type="button">
                                <AddIcon aria-hidden="true" />
                                {m.nav_create_project()}
                            </Button>
                        }
                        description={
                            projects.length === 0
                                ? undefined
                                : m.dashboard_select_project_description()
                        }
                        title={m.nav_projects()}
                    />
                    <PageColumn variant="management">
                        <Suspense fallback={null}>
                            {/* No checklist create button: the page header already
                                carries the one create action for this page. */}
                            <FirstRunChecklist
                                state={checklistQuery.data}
                                workspaceId={global.selectedWorkspaceId}
                            />
                        </Suspense>
                    </PageColumn>
                    {projects.length === 0 ? (
                        checklistShown || !checklistSettled ? null : (
                            <ProjectDirectoryList projects={projects} />
                        )
                    ) : projects.length === 1 ? (
                        <ProjectDirectoryList projects={projects} />
                    ) : (
                        <Suspense fallback={null}>
                            <AllProjectsHome projects={projects} />
                        </Suspense>
                    )}
                    <ProjectCreationDialog
                        finalFocusRef={createProjectTriggerRef}
                        id="project-selection-new-project"
                        name={global.projectName}
                        onNameChange={global.onProjectNameChange}
                        onOpenChange={open => {
                            setCreateProjectOpen(open)
                            if (!open) {
                                global.onProjectNameChange('')
                                global.onProjectTimeZoneChange(detectDefaultProjectTimeZone())
                            }
                        }}
                        onSubmit={global.onCreateProject}
                        onTimeZoneChange={global.onProjectTimeZoneChange}
                        open={createProjectOpen}
                        pending={global.pending}
                        timeZone={global.projectTimeZone}
                    />
                </div>
            </main>
        </DashboardShell>
    )
}

function errorMessage(error: unknown) {
    return formatApiError(error)
}
