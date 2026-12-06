import { createFileRoute } from '@tanstack/react-router'

import { ProjectAccessPage } from '@/components/project-access-page'
import { validatePeopleSearch } from '@/lib/people-highlight'

export const Route = createFileRoute('/dashboard/projects/$projectId/access')({
    validateSearch: validatePeopleSearch,
    component: ProjectPeopleRoute,
})

function ProjectPeopleRoute() {
    return <ProjectAccessPage person={Route.useSearch().person} />
}
