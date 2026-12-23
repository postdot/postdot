import { QueryErrorResetBoundary } from '@tanstack/react-query'
import {
    CatchBoundary,
    createFileRoute,
    Outlet,
    redirect,
    useMatches,
    useRouter,
    type ErrorComponentProps,
} from '@tanstack/react-router'
import { Suspense, type ReactNode } from 'react'

import { AppErrorState } from '@/components/app-error-state'
import { DashboardShell } from '@/components/dashboard-shell'
import { PageLoadingSkeleton } from '@/components/page-loading-skeleton'
import { ProjectAccessBoundary } from '@/components/project-access-boundary'
import {
    ProjectLifecycleBoundary,
    useProjectLifecycle,
} from '@/components/resource-lifecycle-section'
import { ApiError } from '@/lib/api-error'
import { sessionRead, signInRedirect } from '@/lib/auth-required'
import { ChannelIdentityProvider } from '@/lib/channel-identity-context'
import {
    ProjectDashboardProvider,
    useDashboardGlobal,
    useProjectDashboard,
} from '@/lib/dashboard-context'
import { ProjectRealtimeProvider } from '@/lib/project-realtime'
import { loadProjectShell } from '@/lib/project-shell-loader'
import { PublicationComposerProvider } from '@/lib/publication-composer-context'

export const Route = createFileRoute('/dashboard/projects/$projectId')({
    loader: async ({ location, params }) => {
        // Loaders run in the application entry, so the authenticated client loads on demand.
        const { api } = await import('@/lib/api')
        // The project list and the project's own shell are independent reads. Awaiting them in
        // sequence put two round trips before the first project paint on a 4G phone; a shell
        // read for a project the person cannot see resolves to null and takes the redirect.
        // A 401 from either read means the session ended, so the page signs in instead.
        const projectShell = await sessionRead(
            Promise.all([
                api.listProjects(true),
                loadProjectShell(params.projectId).catch(error => {
                    if (
                        error instanceof ApiError &&
                        (error.status === 403 || error.status === 404)
                    ) {
                        return null
                    }
                    throw error
                }),
            ])
        )
        if (projectShell === null) throw signInRedirect(location)
        const [projectList, shell] = projectShell
        const project = projectList.projects.find(candidate => candidate.id === params.projectId)
        if (project === undefined || shell === null) {
            throw redirect({
                to: '/dashboard',
                search: { projectId: 'none' },
                replace: true,
            })
        }

        if (location.pathname === `/dashboard/projects/${params.projectId}`) {
            throw redirect({
                to: '/dashboard/projects/$projectId/overview',
                params,
                replace: true,
            })
        }

        return { project, ...shell }
    },
    component: ProjectDashboardRoute,
    errorComponent: ProjectUnavailable,
})

/** A project whose first reads failed keeps the menu, so the person can retry or go elsewhere. */
function ProjectUnavailable({ error }: ErrorComponentProps) {
    const router = useRouter()
    const global = useDashboardGlobal()
    const { projectId } = Route.useParams()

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
                selectedProject={global.projects.find(({ id }) => id === projectId) ?? null}
                session={global.session}>
                <AppErrorState error={error} inFrame reset={() => void router.invalidate()} />
            </DashboardShell>
        </ProjectRealtimeProvider>
    )
}

function ProjectDashboardRoute() {
    const router = useRouter()
    const routeData = Route.useLoaderData()
    const { project, ...initialData } = routeData

    return (
        <ProjectRealtimeProvider
            key={project.id}
            onProjectUpdated={() => {
                void router.invalidate()
            }}
            projectId={project.id}>
            <ProjectDashboardProvider initialData={initialData} project={project}>
                <PublicationComposerProvider>
                    <ProjectDashboardFrame />
                </PublicationComposerProvider>
            </ProjectDashboardProvider>
        </ProjectRealtimeProvider>
    )
}

/** A page whose reads failed says so in its own place, and its retry asks for them again. */
function ProjectPageBoundary({ children }: { readonly children: ReactNode }) {
    const router = useRouter()
    const pathname = useMatches({ select: matches => matches.at(-1)?.pathname ?? '' })
    return (
        <QueryErrorResetBoundary>
            {({ reset: allowReads }) => (
                <CatchBoundary
                    getResetKey={() => pathname}
                    onCatch={router.options.defaultOnCatch}
                    errorComponent={({ error, reset }) => (
                        <AppErrorState
                            error={error}
                            inFrame
                            reset={() => {
                                allowReads()
                                reset()
                            }}
                        />
                    )}>
                    {children}
                </CatchBoundary>
            )}
        </QueryErrorResetBoundary>
    )
}

function ProjectDashboardFrame() {
    const global = useDashboardGlobal()
    const projectDashboard = useProjectDashboard()
    const lifecycle = useProjectLifecycle(projectDashboard.project.id)
    const editorOwnsAccess = useMatches().some(
        match =>
            match.routeId === '/dashboard/projects/$projectId/publications/$publicationId' ||
            match.routeId === '/dashboard/projects/$projectId/posts/$postId'
    )

    if (projectDashboard.access.status === 'denied' && !editorOwnsAccess) {
        return (
            <ProjectAccessBoundary access={projectDashboard.access} editorOwnsAccess={false}>
                {null}
            </ProjectAccessBoundary>
        )
    }
    return (
        <ChannelIdentityProvider channels={projectDashboard.channels}>
            <DashboardShell
                channels={projectDashboard.channels}
                error={global.error}
                onCreateProject={global.onCreateProject}
                onProjectChange={global.onProjectChange}
                onProjectNameChange={global.onProjectNameChange}
                onSignOut={global.onSignOut}
                pending={global.pending}
                projectName={global.projectName}
                projects={global.projects}
                publisherConnections={projectDashboard.connections}
                projectRole={
                    lifecycle.data?.state === 'active' &&
                    projectDashboard.access.status !== 'denied'
                        ? projectDashboard.projectRole
                        : 'viewer'
                }
                selectedProject={projectDashboard.project}
                session={global.session}>
                <ProjectAccessBoundary
                    access={projectDashboard.access}
                    editorOwnsAccess={editorOwnsAccess}>
                    <ProjectPageBoundary>
                        <Suspense
                            fallback={
                                <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
                                    <PageLoadingSkeleton />
                                </main>
                            }>
                            <ProjectLifecycleBoundary projectId={projectDashboard.project.id}>
                                <Outlet />
                            </ProjectLifecycleBoundary>
                        </Suspense>
                    </ProjectPageBoundary>
                </ProjectAccessBoundary>
            </DashboardShell>
        </ChannelIdentityProvider>
    )
}
