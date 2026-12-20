import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useSearch } from '@tanstack/react-router'

import { PageFrame } from '@/components/page-frame'
import { ProjectPerformanceToolbar } from '@/components/performance/performance-toolbar'
import { WorkspacePerformanceDashboard } from '@/components/performance/workspace-performance-dashboard'
import { api } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { performanceToolbarVisible } from '@/lib/performance-dashboard'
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
    // The header period is a view control over the same record as the dashboard row, so
    // both answer to one history read: the widest window the analytics read accepts,
    // without the client filter, so a filtered zero cannot pose as an empty workspace.
    const publishedHistoryQuery = useQuery({
        queryKey: ['workspace-analytics-history', workspaceId ?? 'none'],
        queryFn: () => api.getWorkspaceAnalytics(workspaceId!, { days: 366 }),
        enabled: workspaceId !== null,
        staleTime: 60_000,
    })
    const hasPublishedHistory = publishedHistoryQuery.isSuccess
        ? publishedHistoryQuery.data.totals.published > 0
        : null
    const showToolbar = performanceToolbarVisible({
        hasPublishedHistory,
        hasActiveFilter: clientId !== null,
    })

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
                showToolbar ? (
                    <ProjectPerformanceToolbar
                        days={days}
                        compare={false}
                        onDaysChange={value => update({ days: value })}
                        onCompareChange={() => undefined}
                    />
                ) : undefined
            }>
            <WorkspacePerformanceDashboard
                workspaceId={workspaceId}
                workspaceName={workspace.name}
                days={days}
                clientId={clientId ?? null}
                hasPublishedHistory={hasPublishedHistory}
                onClientChange={next => update({ clientId: next ?? undefined })}
            />
        </PageFrame>
    )
}
