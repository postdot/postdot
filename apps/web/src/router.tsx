import { installChunkRecovery } from '@postdot/browser-errors/recovery'
import { createRouter } from '@tanstack/react-router'

import * as m from '@/paraglide/messages.js'

import { routeTree } from './routeTree.gen'

installChunkRecovery(
    import.meta.url,
    () =>
        // Draft recovery has a browser fallback, but storage and uploads can fail.
        !window.location.pathname.startsWith('/dashboard') || window.confirm(m.stale_chunk_reload())
)

export const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
    defaultOnCatch: error => {
        window.dispatchEvent(new CustomEvent('postdot:route-error', { detail: error }))
    },
})

declare module '@tanstack/react-router' {
    interface Register {
        router: typeof router
    }
}
