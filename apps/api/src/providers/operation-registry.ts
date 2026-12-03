import type { McpToolEntry } from '../modules/mcp/tool-catalog'

export const nonInteractiveConnectProviders = new Set([
    'custom-http',
    'devto',
    'discord',
    'telegram',
])
export const providerAnalyticsIds = new Set([
    'bluesky',
    'devto',
    'facebook',
    'instagram',
    'mastodon',
])

export const assistantAnalyticsProviders = ['bluesky', 'mastodon', 'devto'] as const
export const assistantAnalyticsMetricDescription =
    'Exact provider metric key, such as Bluesky likeCount, Mastodon favourites_count or DEV page_views.'
export const assistantAnalyticsUnavailable =
    'Saved engagement is available for Bluesky, Mastodon and DEV.'

export const providerConnectionTools: readonly McpToolEntry[] = [
    {
        operationId: 'createDevtoPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance: 'Connects a DEV Community publisher using an API key stored encrypted at rest.',
    },
    {
        operationId: 'createDiscordPublisherConnection',
        rename: { channelId: 'discordChannelId' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Discord bot token and target Discord channel ID stored encrypted at rest.',
    },
    {
        operationId: 'createTelegramPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance: 'Connects a Telegram bot token and chat ID stored encrypted at rest.',
    },
]

export const providerAnalyticsReadTools: readonly McpToolEntry[] = [
    { operationId: 'getBlueskyProviderAnalytics' },
    { operationId: 'getDevtoProviderAnalytics' },
    { operationId: 'getFacebookProviderAnalytics' },
    { operationId: 'getInstagramProviderAnalytics' },
    { operationId: 'getMastodonProviderAnalytics' },
]

export const providerAnalyticsDetailTools: readonly McpToolEntry[] = [
    { operationId: 'getLatestBlueskyProviderAnalytics' },
    { operationId: 'getLatestFacebookProviderAnalytics' },
    { operationId: 'getLatestInstagramProviderAnalytics' },
    { operationId: 'getLatestMastodonProviderAnalytics' },
    { operationId: 'getLatestDevtoProviderAnalytics' },
    { operationId: 'collectBlueskyProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectFacebookProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectInstagramProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectMastodonProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectDevtoProviderAnalytics', openWorld: true, confirm: true },
]
