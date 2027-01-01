import { isProjectServiceId, type ProjectServiceId } from '@postdot/core'
import { createFileRoute } from '@tanstack/react-router'

import { ProjectBotsPage } from '@/components/project-bots-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/bots')({
    // The source that is open, or the service to choose from; without them, the whole page.
    validateSearch: (
        search: Record<string, unknown>
    ): { source?: string; service?: Exclude<ProjectServiceId, 'slack'>; refused?: string } => ({
        ...(typeof search.source === 'string' && search.source !== ''
            ? { source: search.source }
            : {}),
        ...(isProjectServiceId(search.service) && search.service !== 'slack'
            ? { service: search.service }
            : {}),
        ...(typeof search.refused === 'string' ? { refused: search.refused } : {}),
    }),
    component: BotsRoute,
})

function BotsRoute() {
    const { source, service, refused } = Route.useSearch()
    return <ProjectBotsPage sourceId={source} service={service} refused={refused} />
}
