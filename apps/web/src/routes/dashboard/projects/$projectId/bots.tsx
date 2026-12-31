import { createFileRoute } from '@tanstack/react-router'

import { ProjectBotsPage } from '@/components/project-bots-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/bots')({
    // The source that is open; without it, the whole page.
    validateSearch: (search: Record<string, unknown>): { source?: string } =>
        typeof search.source === 'string' && search.source !== '' ? { source: search.source } : {},
    component: BotsRoute,
})

function BotsRoute() {
    const { source } = Route.useSearch()
    return <ProjectBotsPage sourceId={source} />
}
