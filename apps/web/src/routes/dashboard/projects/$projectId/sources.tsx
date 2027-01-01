import { isProjectServiceId, type ProjectServiceId } from '@postdot/core'
import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * The sources moved to the page of the Assistant and the bots: an address kept somewhere follows.
 * A service sends people back here too, with what was connected or why it was not.
 */
export const Route = createFileRoute('/dashboard/projects/$projectId/sources')({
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
    beforeLoad: ({ params, search }) => {
        throw redirect({
            to: '/dashboard/projects/$projectId/bots',
            params,
            search,
            replace: true,
        })
    },
})
