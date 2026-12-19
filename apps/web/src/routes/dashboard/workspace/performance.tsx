import { createFileRoute, useSearch } from '@tanstack/react-router'

import { PageFrame } from '@/components/page-frame'
import { ProjectPerformanceToolbar } from '@/components/performance/performance-toolbar'
import { WorkspacePerformanceDashboard } from '@/components/performance/workspace-performance-dashboard'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { performancePeriod } from '@/lib/publication-performance-search'
import * as m from '@/paraglide/messages.js'

/**
 * The workspace view is the same page at a different unit: every project the caller may
 * open, in one period, with the client as the only extra filter. It has its own route
 * because projects are the writing unit and a workspace is the reporting unit; a workspace
 * without projects still needs a page that says so.
 */
export const Route = createFileRoute('/dashboard/workspace/performance')({
    validateSearch: (search: Record<string, unknown>) => ({
        workspaceId:
            typeof search.workspaceId === 'string' && search.workspaceId.length > 0
                ? search.workspaceId
                : undefined,
        days: performancePeriod(search.days),
        clientId:
            typeof search.clientId === 'string' && search.clientId.length > 0
                ? search.clientId
                : undefined,
    }),
    component: WorkspacePerformanceRoute,
})

function WorkspacePerformanceRoute() {
    const { days, clientId } = Route.useSearch()
    const search = useSearch({ strict: false }) as { workspaceId?: string }
    const navigate = Route.useNavigate()
    const { workspaces, selectedWorkspaceId } = useDashboardGlobal()
    const workspaceId = search.workspaceId ?? selectedWorkspaceId
    const workspace = workspaces.find(entry => entry.id === workspaceId) ?? null

    if (workspaceId === null || workspace === null) {
        return (
            <PageFrame title={m.nav_performance()}>
                <p className="mt-4 text-sm text-muted-foreground">
                    {m.performance_workspace_empty()}
                </p>
            </PageFrame>
        )
    }

    const update = (next: Record<string, unknown>) =>
        void navigate({ search: current => ({ ...current, ...next }), replace: true })

    return (
        <PageFrame
            title={m.nav_performance()}
            action={
                <ProjectPerformanceToolbar
                    days={days}
                    compare={false}
                    onDaysChange={value => update({ days: value })}
                    onCompareChange={() => undefined}
                />
            }>
            <WorkspacePerformanceDashboard
                workspaceId={workspaceId}
                workspaceName={workspace.name}
                days={days}
                clientId={clientId ?? null}
                onClientChange={next => update({ clientId: next ?? undefined })}
            />
        </PageFrame>
    )
}
