import { createFileRoute, redirect } from '@tanstack/react-router'

import { ProjectHome } from '@/components/project-home'
import { calendarSearch } from '@/lib/calendar-search'

export const Route = createFileRoute('/dashboard/projects/$projectId/overview')({
    beforeLoad: ({ location, params }) => {
        // The calendar lived here before 0.12: a saved link to a day, a view or a filter still
        // opens it.
        const search = calendarSearch(location.search as Record<string, unknown>)
        if (Object.keys(search).length > 0)
            throw redirect({
                to: '/dashboard/projects/$projectId/calendar',
                params,
                search,
                replace: true,
            })
    },
    component: ProjectHome,
})
