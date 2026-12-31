import { createFileRoute, redirect } from '@tanstack/react-router'

/** The sources moved to the page of the Assistant and the bots: an address kept somewhere follows. */
export const Route = createFileRoute('/dashboard/projects/$projectId/sources')({
    validateSearch: (search: Record<string, unknown>): { source?: string } =>
        typeof search.source === 'string' && search.source !== '' ? { source: search.source } : {},
    beforeLoad: ({ params, search }) => {
        throw redirect({
            to: '/dashboard/projects/$projectId/bots',
            params,
            search,
            replace: true,
        })
    },
})
