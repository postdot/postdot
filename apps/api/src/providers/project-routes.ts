import type { BlueskyFetcher, BlueskyThreadReader } from '@postdot/bluesky'
import type { AccessStore, ProviderAnalyticsStore } from '@postdot/db'
import type { DevtoCommentsReader } from '@postdot/devto'
import type {
    FacebookAnalyticsReader,
    FacebookCommentsReader,
    FacebookFetcher,
} from '@postdot/facebook'
import type {
    InstagramAnalyticsReader,
    InstagramCommentsReader,
    InstagramFetcher,
} from '@postdot/instagram'
import type { MastodonThreadReader, MastodonAnalyticsReader } from '@postdot/mastodon'

import type { ProjectModuleOptions } from '../modules/projects'
import type { AuthenticatedElysia } from '../modules/projects/types'
import { createBlueskyAnalyticsService, type BlueskyAnalyticsService } from './bluesky/analytics'
import { registerBlueskyAnalyticsRoutes } from './bluesky/analytics-routes'
import { createProviderCommentsReaders } from './comments-readers'
import { registerConnectedAnalyticsRoutes } from './connected-analytics-routes'
import { createDevtoAnalyticsService, type DevtoAnalyticsService } from './devto/analytics'
import { registerDevtoAnalyticsRoutes } from './devto/analytics-routes'
import { createFacebookAnalyticsService, type FacebookAnalyticsService } from './facebook/analytics'
import { registerFacebookAnalyticsRoutes } from './facebook/analytics-routes'
import {
    createInstagramAnalyticsService,
    type InstagramAnalyticsService,
} from './instagram/analytics'
import { registerInstagramAnalyticsRoutes } from './instagram/analytics-routes'
import { createLinkedInAnalytics } from './linkedin/analytics'
import { createMastodonAnalyticsService } from './mastodon/analytics'
import { registerMastodonAnalyticsRoutes } from './mastodon/analytics-routes'
import type { ProviderConnectionFetchers } from './routes'
import { createXAnalytics } from './x/analytics'

function registerProviderAnalyticsRoutes<const Routes extends Record<string, unknown>>(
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

export interface ProjectProviderOptions extends ProviderConnectionFetchers {
    readonly blueskyCommentsReader?: BlueskyThreadReader
    readonly mastodonCommentsReader?: MastodonThreadReader
    readonly facebookCommentsReader?: FacebookCommentsReader
    readonly instagramCommentsReader?: InstagramCommentsReader
    readonly devtoCommentsReader?: DevtoCommentsReader
    readonly mastodonAnalyticsReader?: MastodonAnalyticsReader
    readonly facebookAnalyticsReader?: FacebookAnalyticsReader
    readonly facebookAnalyticsFetcher?: FacebookFetcher
    readonly instagramAnalyticsReader?: InstagramAnalyticsReader
    readonly instagramAnalyticsFetcher?: InstagramFetcher
    readonly blueskyAnalyticsFetcher?: BlueskyFetcher
    readonly blueskyAnalyticsTimeoutMs?: number
    readonly blueskyAnalyticsNow?: () => number
}

export function registerProjectProviderAnalytics<const Routes extends Record<string, unknown>>(
    analyticsRoutes: AuthenticatedElysia<Routes>,
    options: ProjectModuleOptions
) {
    const providerAnalyticsRoutes = registerProviderAnalyticsRoutes(
        analyticsRoutes,
        options.providerAnalytics,
        createBlueskyAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            fetcher: options.blueskyAnalyticsFetcher,
            timeoutMs: options.blueskyAnalyticsTimeoutMs,
            now: options.blueskyAnalyticsNow,
        }),
        createDevtoAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            fetcher: options.devtoFetcher,
            now: options.now,
        }),
        createFacebookAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            manual: options.manualStore,
            access: options.access,
            reader: options.facebookAnalyticsReader,
            fetcher: options.facebookAnalyticsFetcher,
            now: options.now,
        }),
        createInstagramAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            manual: options.manualStore,
            access: options.access,
            reader: options.instagramAnalyticsReader,
            fetcher: options.instagramAnalyticsFetcher,
            now: options.now,
        }),
        options.access
    )
    const mastodon = registerMastodonAnalyticsRoutes(
        providerAnalyticsRoutes,
        options.providerAnalytics,
        createMastodonAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            manual: options.manualStore,
            access: options.access,
            publisher: options.publisher,
            reader: options.mastodonAnalyticsReader,
            now: options.now,
        }),
        options.access
    )
    return registerConnectedAnalyticsRoutes(
        registerConnectedAnalyticsRoutes(
            mastodon,
            options.providerAnalytics,
            options.access,
            'x',
            'X',
            'X',
            createXAnalytics(options).collect
        ),
        options.providerAnalytics,
        options.access,
        'linkedin',
        'LinkedIn',
        'LinkedIn',
        createLinkedInAnalytics(options).collect
    )
}

export function createProjectCommentsReaders(options: ProjectProviderOptions) {
    return createProviderCommentsReaders({
        reader: options.blueskyCommentsReader,
        mastodonReader: options.mastodonCommentsReader,
        facebookReader: options.facebookCommentsReader,
        instagramReader: options.instagramCommentsReader,
        devtoReader: options.devtoCommentsReader,
    })
}
