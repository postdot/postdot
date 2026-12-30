import type { BlueskyFetcher, BlueskyThreadReader } from '@postdot/bluesky'
import type { DailydevCommentsReader } from '@postdot/dailydev'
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
import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../plugins/auth'
import { createBlueskyAnalyticsService, type BlueskyAnalyticsService } from './bluesky/analytics'
import { registerBlueskyAnalyticsRoutes } from './bluesky/analytics-routes'
import { createProviderCommentsReaders } from './comments-readers'
import { registerConnectedAnalyticsRoutes } from './connected-analytics-routes'
import { createDailydevAnalyticsService, type DailydevAnalyticsService } from './dailydev/analytics'
import { registerDailydevAnalyticsRoutes } from './dailydev/analytics-routes'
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
    dailydev: DailydevAnalyticsService,
    devto: DevtoAnalyticsService,
    facebook: FacebookAnalyticsService,
    instagram: InstagramAnalyticsService,
    access: AccessStore
) {
    const withBluesky = registerBlueskyAnalyticsRoutes(
        widenAuthenticatedElysia(app),
        store,
        bluesky,
        access
    )
    const withDailydev = registerDailydevAnalyticsRoutes(
        widenAuthenticatedElysia(withBluesky),
        store,
        dailydev,
        access
    )
    const withDevto = registerDevtoAnalyticsRoutes(
        widenAuthenticatedElysia(withDailydev),
        store,
        devto,
        access
    )
    const withFacebook = registerFacebookAnalyticsRoutes(
        widenAuthenticatedElysia(withDevto),
        store,
        facebook,
        access
    )
    const withInstagram = registerInstagramAnalyticsRoutes(
        widenAuthenticatedElysia(withFacebook),
        store,
        instagram,
        access
    )
    return preserveAuthenticatedRoutes<
        Routes &
            (typeof withBluesky)['~Routes'] &
            (typeof withDailydev)['~Routes'] &
            (typeof withDevto)['~Routes'] &
            (typeof withFacebook)['~Routes'] &
            (typeof withInstagram)['~Routes']
    >(withInstagram)
}

export interface ProjectProviderOptions extends ProviderConnectionFetchers {
    readonly blueskyCommentsReader?: BlueskyThreadReader
    readonly mastodonCommentsReader?: MastodonThreadReader
    readonly facebookCommentsReader?: FacebookCommentsReader
    readonly instagramCommentsReader?: InstagramCommentsReader
    readonly dailydevCommentsReader?: DailydevCommentsReader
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

/**
 * The analytics services one API process serves. Constructed once and shared by the HTTP
 * routes and the scheduled collection runtime, so a manual refresh and a background read run
 * through the same provider code and the same access checks.
 */
export function createProviderAnalyticsServices(options: ProjectModuleOptions) {
    return {
        bluesky: createBlueskyAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            fetcher: options.blueskyAnalyticsFetcher,
            timeoutMs: options.blueskyAnalyticsTimeoutMs,
            now: options.blueskyAnalyticsNow,
        }),
        dailydev: createDailydevAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            fetcher: options.dailydevFetcher,
            now: options.now,
        }),
        devto: createDevtoAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            fetcher: options.devtoFetcher,
            now: options.now,
        }),
        facebook: createFacebookAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            manual: options.manualStore,
            access: options.access,
            reader: options.facebookAnalyticsReader,
            fetcher: options.facebookAnalyticsFetcher,
            now: options.now,
        }),
        instagram: createInstagramAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            publisher: options.publisher,
            manual: options.manualStore,
            access: options.access,
            reader: options.instagramAnalyticsReader,
            fetcher: options.instagramAnalyticsFetcher,
            now: options.now,
        }),
        mastodon: createMastodonAnalyticsService({
            providerAnalytics: options.providerAnalytics,
            manual: options.manualStore,
            access: options.access,
            publisher: options.publisher,
            reader: options.mastodonAnalyticsReader,
            now: options.now,
        }),
        x: createXAnalytics(options),
        linkedin: createLinkedInAnalytics(options),
    }
}

export type ProviderAnalyticsServices = ReturnType<typeof createProviderAnalyticsServices>

export function registerProjectProviderAnalytics<const Routes extends Record<string, unknown>>(
    analyticsRoutes: AuthenticatedElysia<Routes>,
    options: ProjectModuleOptions,
    services: ProviderAnalyticsServices = createProviderAnalyticsServices(options)
) {
    const providerAnalyticsRoutes = registerProviderAnalyticsRoutes(
        widenAuthenticatedElysia(analyticsRoutes),
        options.providerAnalytics,
        services.bluesky,
        services.dailydev,
        services.devto,
        services.facebook,
        services.instagram,
        options.access
    )
    const mastodon = registerMastodonAnalyticsRoutes(
        widenAuthenticatedElysia(providerAnalyticsRoutes),
        options.providerAnalytics,
        services.mastodon,
        options.access
    )
    const withX = registerConnectedAnalyticsRoutes(
        widenAuthenticatedElysia(mastodon),
        options.providerAnalytics,
        options.access,
        'x',
        'X',
        'X',
        services.x.collect
    )
    const withLinkedIn = registerConnectedAnalyticsRoutes(
        widenAuthenticatedElysia(withX),
        options.providerAnalytics,
        options.access,
        'linkedin',
        'LinkedIn',
        'LinkedIn',
        services.linkedin.collect
    )
    return preserveAuthenticatedRoutes<
        Routes &
            (typeof providerAnalyticsRoutes)['~Routes'] &
            (typeof mastodon)['~Routes'] &
            (typeof withX)['~Routes'] &
            (typeof withLinkedIn)['~Routes']
    >(withLinkedIn)
}

export function createProjectCommentsReaders(options: ProjectProviderOptions) {
    return createProviderCommentsReaders({
        reader: options.blueskyCommentsReader,
        mastodonReader: options.mastodonCommentsReader,
        facebookReader: options.facebookCommentsReader,
        instagramReader: options.instagramCommentsReader,
        dailydevReader: options.dailydevCommentsReader,
        devtoReader: options.devtoCommentsReader,
    })
}
