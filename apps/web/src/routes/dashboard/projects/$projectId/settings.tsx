import { createFileRoute, redirect } from '@tanstack/react-router'

import { ProjectSettingsPage } from '@/components/project-settings-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/settings')({
    beforeLoad: ({ location, params }) => {
        // The guidelines moved to the page of the Assistant and the bots.
        if (location.hash === 'project-guidelines')
            throw redirect({
                to: '/dashboard/projects/$projectId/bots',
                params,
                hash: location.hash,
                replace: true,
            })
    },
    component: ProjectSettingsPage,
})
