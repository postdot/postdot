import { createFileRoute } from '@tanstack/react-router'

import { ProjectSourcesPage } from '@/components/sources/project-sources-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/sources')({
    // The source that is open; without it, the list.
    validateSearch: (search: Record<string, unknown>): { source?: string } =>
        typeof search.source === 'string' && search.source !== '' ? { source: search.source } : {},
    component: SourcesRoute,
})

function SourcesRoute() {
    const { source } = Route.useSearch()
    return <ProjectSourcesPage sourceId={source} />
}
