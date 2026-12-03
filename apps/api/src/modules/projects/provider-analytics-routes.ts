import type { AccessStore, ProviderAnalyticsStore } from '@postdot/db'

import type { BlueskyAnalyticsService } from '../../providers/bluesky/analytics'
import { registerBlueskyAnalyticsRoutes } from '../../providers/bluesky/analytics-routes'
import type { DevtoAnalyticsService } from '../../providers/devto/analytics'
import { registerDevtoAnalyticsRoutes } from '../../providers/devto/analytics-routes'
import type { FacebookAnalyticsService } from '../../providers/facebook/analytics'
import { registerFacebookAnalyticsRoutes } from '../../providers/facebook/analytics-routes'
import type { InstagramAnalyticsService } from '../../providers/instagram/analytics'
import { registerInstagramAnalyticsRoutes } from '../../providers/instagram/analytics-routes'
import type { AuthenticatedElysia } from './types'
export function registerProviderAnalyticsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    store: ProviderAnalyticsStore,
    bluesky: BlueskyAnalyticsService,
    devto: DevtoAnalyticsService,
    facebook: FacebookAnalyticsService,
    instagram: InstagramAnalyticsService,
    access: AccessStore
) {
    return registerInstagramAnalyticsRoutes(
        registerFacebookAnalyticsRoutes(
            registerDevtoAnalyticsRoutes(
                registerBlueskyAnalyticsRoutes(app, store, bluesky, access),
                store,
                devto,
                access
            ),
            store,
            facebook,
            access
        ),
        store,
        instagram,
        access
    )
}
