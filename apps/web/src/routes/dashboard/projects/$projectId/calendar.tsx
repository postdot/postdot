import { createFileRoute } from '@tanstack/react-router'

import { ProjectCalendar } from '@/components/project-calendar'
import { calendarSearch } from '@/lib/calendar-search'

export const Route = createFileRoute('/dashboard/projects/$projectId/calendar')({
    validateSearch: calendarSearch,
    component: ProjectCalendar,
})
