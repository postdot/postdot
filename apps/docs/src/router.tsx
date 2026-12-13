import { afterPageLoad, installChunkRecovery } from '@postdot/browser-errors/recovery'
import { createRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

export function getRouter() {
    const dsn = import.meta.env.VITE_SENTRY_DSN
    if (typeof window !== 'undefined') {
        installChunkRecovery(import.meta.url)
        if (dsn && navigator.doNotTrack !== '1') {
            afterPageLoad(() => {
                void import('@postdot/browser-errors/reporter')
                    .then(({ startBrowserErrorReporter }) =>
                        startBrowserErrorReporter({
                            dsn,
                            surface: 'docs',
                            release: import.meta.env.VITE_APP_RELEASE,
                        })
                    )
                    .catch(() => {})
            })
        }
    }

    return createRouter({
        routeTree,
        defaultPreload: 'intent',
        scrollRestoration: true,
        scrollRestorationBehavior: 'instant',
        trailingSlash: 'never',
        ...(dsn
            ? {
                  defaultOnCatch: (error: unknown) => {
                      if (typeof window !== 'undefined')
                          window.dispatchEvent(
                              new CustomEvent('postdot:route-error', { detail: error })
                          )
                  },
              }
            : {}),
    })
}

declare module '@tanstack/react-router' {
    interface Register {
        router: ReturnType<typeof getRouter>
    }
}
