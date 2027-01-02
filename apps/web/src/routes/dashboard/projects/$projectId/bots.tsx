import { isProjectServiceId, type ProjectServiceId } from '@postdot/core'
import { createFileRoute } from '@tanstack/react-router'

import { ProjectBotsPage } from '@/components/project-bots-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/bots')({
    // The source that is open, or the service to choose from; without them, the whole page.
    validateSearch: (
        search: Record<string, unknown>
    ): {
        source?: string
        service?: ProjectServiceId
        refused?: string
        doc?: string
        offset?: number
        length?: number
    } => ({
        ...(typeof search.source === 'string' && search.source !== ''
            ? { source: search.source }
            : {}),
        ...(isProjectServiceId(search.service) ? { service: search.service } : {}),
        ...(typeof search.refused === 'string' ? { refused: search.refused } : {}),
        ...(typeof search.doc === 'string' && search.doc !== '' ? { doc: search.doc } : {}),
        ...(typeof search.offset === 'string' && /^\d+$/u.test(search.offset)
            ? { offset: Number(search.offset) }
            : {}),
        ...(typeof search.length === 'string' && /^\d+$/u.test(search.length)
            ? { length: Number(search.length) }
            : {}),
    }),
    component: BotsRoute,
})

function BotsRoute() {
    const { source, service, refused, doc, offset, length } = Route.useSearch()
    return (
        <ProjectBotsPage
            sourceId={source}
            service={service}
            refused={refused}
            documentId={doc}
            documentOffset={offset}
            documentLength={length}
        />
    )
}
