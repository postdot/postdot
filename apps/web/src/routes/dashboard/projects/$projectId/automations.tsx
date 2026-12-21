import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { PageFrame } from '@/components/page-frame'
import { ProjectAutomationsPage } from '@/components/project-automations-page'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/projects/$projectId/automations')({
    component: AutomationsRoute,
})

function AutomationsRoute() {
    const [headerAction, setHeaderAction] = useState<HTMLDivElement | null>(null)
    return (
        <PageFrame
            action={<div ref={setHeaderAction} />}
            column="management"
            description={m.automations_description()}
            title={m.automations_title()}>
            <ProjectAutomationsPage headerAction={headerAction} />
        </PageFrame>
    )
}
