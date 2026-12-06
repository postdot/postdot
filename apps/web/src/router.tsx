import { createRouter } from '@tanstack/react-router'

import { installErrorTracking, reportError } from '@/lib/error-tracking'

import { routeTree } from './routeTree.gen'

installErrorTracking()

export const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
    defaultOnCatch: error => {
        reportError(error)
    },
})

declare module '@tanstack/react-router' {
    interface Register {
        router: typeof router
    }
}
