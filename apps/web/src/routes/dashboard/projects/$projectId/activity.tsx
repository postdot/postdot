import { createFileRoute } from '@tanstack/react-router'

import { PageFrame } from '@/components/page-frame'
import { ProjectActivityFeed } from '@/components/project-activity-feed'
import { useProjectDashboard } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/projects/$projectId/activity')({
    component: ActivityRoute,
})

function ActivityRoute() {
    const { project } = useProjectDashboard()
    return (
        <PageFrame title={m.activity_feed_title()}>
            <ProjectActivityFeed projectId={project.id} timeZone={project.timeZone} />
        </PageFrame>
    )
}
