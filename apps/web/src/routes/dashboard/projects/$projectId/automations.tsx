import { createFileRoute } from '@tanstack/react-router'

import { PageFrame } from '@/components/page-frame'
import { ProjectAutomationsPage } from '@/components/project-automations-page'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/projects/$projectId/automations')({
    component: AutomationsRoute,
})

function AutomationsRoute() {
    return (
        <PageFrame
            column="management"
            description={m.automations_description()}
            title={m.automations_title()}>
            <ProjectAutomationsPage />
        </PageFrame>
    )
}
