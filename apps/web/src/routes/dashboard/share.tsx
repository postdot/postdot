import { createFileRoute } from '@tanstack/react-router'

import { IncomingSharePage } from '@/components/incoming-share-page'

export const Route = createFileRoute('/dashboard/share')({
    // Set when a share did not arrive: an older one still waiting is not what was just sent.
    validateSearch: (search: Record<string, unknown>): { missed?: true } =>
        search.missed === true ? { missed: true } : {},
    component: IncomingShareRoute,
})

function IncomingShareRoute() {
    return <IncomingSharePage missed={Route.useSearch().missed === true} />
}
