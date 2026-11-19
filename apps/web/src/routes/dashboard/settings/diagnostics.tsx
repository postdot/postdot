import { createFileRoute } from '@tanstack/react-router'

import { DiagnosticsPage } from '@/components/diagnostics-page'

export const Route = createFileRoute('/dashboard/settings/diagnostics')({
    validateSearch: (search: Record<string, unknown>) => ({
        projectId:
            typeof search.projectId === 'string' && search.projectId.length > 0
                ? search.projectId
                : undefined,
        workspaceId:
            typeof search.workspaceId === 'string' && search.workspaceId.length > 0
                ? search.workspaceId
                : undefined,
    }),
    component: DiagnosticsPage,
})
