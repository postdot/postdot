import { createRouter } from '@tanstack/react-router'

import { installErrorTracking, reportError } from '@/lib/error-tracking'

import { routeTree } from './routeTree.gen'

export function getRouter() {
    installErrorTracking()

    return createRouter({
        routeTree,
        defaultPreload: 'intent',
        scrollRestoration: true,
        trailingSlash: 'never',
        defaultOnCatch: error => {
            reportError(error)
        },
    })
}

declare module '@tanstack/react-router' {
    interface Register {
        router: ReturnType<typeof getRouter>
    }
}
