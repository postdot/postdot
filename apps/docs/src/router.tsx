import { afterPageLoad, installChunkRecovery } from '@postdot/browser-errors/recovery'
import { createRouter } from '@tanstack/react-router'

import { localeFromPathname, scrollRestorationKey } from './lib/i18n'
import { preloadLocale } from './lib/locale-data'
import { routeTree } from './routeTree.gen'

function RoutePendingFallback() {
    return null
}

/**
 * Settle the locale chunk the first client render reads with `use()`.
 *
 * Hydration does not re-run the route loaders that preload the chunk on the
 * server, so without this the first render suspends on the dynamic import
 * and the router swaps the prerendered tree for its pending fallback until
 * it resolves: a visible blank page on every cold load. The prerendered page
 * stays painted while `hydrate` runs, so awaiting the chunk here costs no
 * flash, only a later interactivity start.
 */
async function preloadHydrationLocale() {
    if (typeof window === 'undefined') return
    const locale = localeFromPathname(window.location.pathname)
    const { preloadPublicCopy } = await import('./lib/public-copy').catch(() => ({
        preloadPublicCopy: async () => {},
    }))
    const jobs: Promise<unknown>[] = [preloadLocale(locale), preloadPublicCopy(locale)]
    if (window.location.pathname.includes('/alternatives')) {
        jobs.push(import('./lib/alternatives-copy').then(m => m.preloadAlternatives(locale)))
    }
    await Promise.all(jobs).catch(() => {})
}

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
        hydrate: preloadHydrationLocale,
        // Registered only so `defaultPendingMs` applies: the router keeps the
        // current screen while a load is pending, and presents this component
        // when the delay elapses. Ten seconds exceeds any cold first load, so
        // in practice the current screen simply stays until the new locale
        // chunk is ready instead of flashing the empty pending fallback.
        defaultPendingComponent: RoutePendingFallback,
        defaultPendingMs: 10_000,
        defaultPreload: 'intent',
        scrollRestoration: true,
        scrollRestorationBehavior: 'instant',
        // One reading position per page, whichever language it is read in: the
        // default key is the history entry or the whole href, so a switch
        // between locales would restore nothing and jump to the top.
        getScrollRestorationKey: location => scrollRestorationKey(location.href),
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
