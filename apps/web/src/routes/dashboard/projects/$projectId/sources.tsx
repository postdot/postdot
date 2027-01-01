import { createFileRoute, redirect } from '@tanstack/react-router'

/** The sources moved to the page of the Assistant and the bots: an address kept somewhere follows. */
export const Route = createFileRoute('/dashboard/projects/$projectId/sources')({
    validateSearch: (
        search: Record<string, unknown>
    ): { source?: string; connection?: string } => ({
        ...(typeof search.source === 'string' && search.source !== ''
            ? { source: search.source }
            : {}),
        // Notion was just approved: its pages are chosen next.
        ...(typeof search.connection === 'string' ? { connection: search.connection } : {}),
    }),
    beforeLoad: ({ params, search: { source, connection } }) => {
        throw redirect({
            to: '/dashboard/projects/$projectId/bots',
            params,
            search: {
                ...(source === undefined ? {} : { source }),
                ...(connection === undefined ? {} : { service: 'notion' as const }),
            },
            replace: true,
        })
    },
})
