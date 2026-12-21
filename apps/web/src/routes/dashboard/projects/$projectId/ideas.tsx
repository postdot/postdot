import { createFileRoute } from '@tanstack/react-router'

import { PageFrame } from '@/components/page-frame'
import { ProjectIdeasPage } from '@/components/project-ideas-page'
import { useProjectDashboard } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/projects/$projectId/ideas')({
    component: IdeasRoute,
})

function IdeasRoute() {
    const { project } = useProjectDashboard()
    return (
        <PageFrame column="management" title={m.ideas_title()}>
            <ProjectIdeasPage projectId={project.id} timeZone={project.timeZone} />
        </PageFrame>
    )
}
