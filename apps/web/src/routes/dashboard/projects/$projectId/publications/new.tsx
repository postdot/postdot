import { createFileRoute, Navigate } from '@tanstack/react-router'

import { NewPublicationPage } from '@/components/new-publication-page'
import { PageLoadingSkeleton } from '@/components/page-loading-skeleton'
import { useProjectLifecycle } from '@/components/resource-lifecycle-section'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { parseCalendarDate, parseCalendarTime } from '@/lib/publication-authoring'

export interface NewPublicationSearch {
    date?: string
    time?: string
    editor?: 'tiptap' | 'legacy'
}

export const Route = createFileRoute('/dashboard/projects/$projectId/publications/new')({
    validateSearch: (search: Record<string, unknown>): NewPublicationSearch => {
        const date = parseCalendarDate(search.date)
        const time = parseCalendarTime(search.time)
        return {
            ...(date === undefined ? {} : { date }),
            ...(time === undefined ? {} : { time }),
            ...(import.meta.env.DEV && (search.editor === 'tiptap' || search.editor === 'legacy')
                ? { editor: search.editor as 'tiptap' | 'legacy' }
                : {}),
        }
    },
    component: NewPublicationRoute,
})

function NewPublicationRoute() {
    const { date, time, editor } = Route.useSearch()
    const { project, projectRole, access } = useProjectDashboard()
    const lifecycle = useProjectLifecycle(project.id)
    // While the lifecycle read is open the composer shows its skeleton, never a
    // blank screen that silently swallows clicks (the post page does the same).
    if (!lifecycle.data)
        return (
            <div className="px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
                <PageLoadingSkeleton rows={4} />
            </div>
        )
    if (
        (access.status === 'confirmed' && projectRole === 'viewer') ||
        lifecycle.data.state !== 'active'
    ) {
        return (
            <Navigate
                to="/dashboard/projects/$projectId/queue"
                params={{ projectId: project.id }}
                search={{ filter: undefined, sort: undefined, tagIds: undefined }}
                replace
            />
        )
    }
    return (
        <NewPublicationPage
            calendarDate={date}
            calendarTime={time}
            configuredEditor={!(import.meta.env.DEV && editor === 'legacy')}
        />
    )
}
