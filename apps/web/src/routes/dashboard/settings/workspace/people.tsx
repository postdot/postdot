import { createFileRoute } from '@tanstack/react-router'

import { WorkspaceAdministrationPage } from '@/components/workspace-administration-page'
import { validatePeopleSearch } from '@/lib/people-highlight'

export const Route = createFileRoute('/dashboard/settings/workspace/people')({
    validateSearch: validatePeopleSearch,
    component: WorkspaceRoute,
})
function WorkspaceRoute() {
    return <WorkspaceAdministrationPage view="people" person={Route.useSearch().person} />
}
