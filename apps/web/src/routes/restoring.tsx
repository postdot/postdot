import { createFileRoute } from '@tanstack/react-router'

import { RestoringScreen } from '@/components/restoring-screen'

/**
 * Where a person waits while a restore replaces everything. It lives outside the dashboard: for
 * a moment there is no server, then a server where nobody is signed in.
 */
export const Route = createFileRoute('/restoring')({
    validateSearch: (
        search: Record<string, unknown>
    ): { readonly since: number; readonly restart: 'container' | 'service' | 'nobody' } => ({
        since: Number.isSafeInteger(search.since) ? Number(search.since) : 0,
        restart:
            search.restart === 'container' || search.restart === 'service'
                ? search.restart
                : 'nobody',
    }),
    component: RestoringRoute,
})

function RestoringRoute() {
    return <RestoringScreen {...Route.useSearch()} />
}
