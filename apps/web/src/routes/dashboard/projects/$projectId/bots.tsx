import { createFileRoute } from '@tanstack/react-router'

import { ProjectBotsPage } from '@/components/project-bots-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/bots')({
    // The source that is open, or the service to choose from; without them, the whole page.
    validateSearch: (
        search: Record<string, unknown>
    ): { source?: string; service?: 'github' | 'notion' } => ({
        ...(typeof search.source === 'string' && search.source !== ''
            ? { source: search.source }
            : {}),
        ...(search.service === 'github' || search.service === 'notion'
            ? { service: search.service }
            : {}),
    }),
    component: BotsRoute,
})

function BotsRoute() {
    const { source, service } = Route.useSearch()
    return <ProjectBotsPage sourceId={source} service={service} />
}
