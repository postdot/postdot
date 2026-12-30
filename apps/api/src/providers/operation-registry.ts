import type { McpToolEntry } from '../modules/mcp/tool-catalog'

export const nonInteractiveConnectProviders = new Set([
    'custom-http',
    'dailydev',
    'devto',
    'ghost',
    'hashnode',
    'wordpress',
    'misskey',
    'pixelfed',
    'reddit',
    'medium',
    'slack',
    'matrix',
    'discourse',
    'pinterest',
    'micropub',
    'discord',
    'telegram',
    'threads',
    'tiktok',
    'lemmy',
    'nostr',
])
export const providerAnalyticsIds = new Set([
    'bluesky',
    'dailydev',
    'devto',
    'facebook',
    'instagram',
    'mastodon',
    'x',
    'linkedin',
])

// Every provider whose saved engagement Postdot collects; kept equal to providerAnalyticsIds
// and to assistantHistoryProvider in packages/core/src/assistant-block.ts (registry test).
export const assistantAnalyticsProviders = [
    'bluesky',
    'dailydev',
    'devto',
    'facebook',
    'instagram',
    'mastodon',
    'x',
    'linkedin',
] as const
export const assistantAnalyticsMetricDescription =
    'Exact provider metric key, such as Bluesky likeCount, Mastodon favourites_count, DEV page_views or LinkedIn impressions.'
export const assistantAnalyticsUnavailable =
    'Saved engagement is available for Bluesky, Mastodon, DEV, Facebook, Instagram, X and LinkedIn.'

export const providerConnectionTools: readonly McpToolEntry[] = [
    {
        operationId: 'createMicropubPublisherConnection',
        rename: { endpointUrl: 'micropubEndpointUrl', accessToken: 'micropubAccessToken' },
        openWorld: true,
        confirm: true,
        guidance: 'Connects a Micropub endpoint using an access token stored encrypted at rest.',
    },
    {
        operationId: 'createTikTokPublisherConnection',
        rename: {
            accessToken: 'tiktokAccessToken',
            refreshToken: 'tiktokRefreshToken',
            clientKey: 'tiktokClientKey',
            clientSecret: 'tiktokClientSecret',
        },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a TikTok creator account using an access token stored encrypted at rest. Optionally stores a refresh token with the TikTok client key and secret so Postdot can renew access.',
    },
    {
        operationId: 'createDiscoursePublisherConnection',
        rename: { categoryId: 'discourseCategoryId' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Discourse forum using an API username and API key stored encrypted at rest.',
    },
    {
        operationId: 'createPinterestPublisherConnection',
        rename: { boardId: 'pinterestBoardId' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Pinterest account using an access token and board ID stored encrypted at rest.',
    },
    {
        operationId: 'createMatrixPublisherConnection',
        rename: { roomId: 'matrixRoomId' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Matrix homeserver, room ID and access token stored encrypted at rest.',
    },
    {
        operationId: 'createRedditPublisherConnection',
        rename: { subreddit: 'redditSubreddit' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Reddit account using a direct OAuth access token and a target subreddit name stored encrypted at rest.',
    },
    {
        operationId: 'createMediumPublisherConnection',
        rename: { publicationId: 'mediumPublicationId' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Medium account using a direct integration token stored encrypted at rest, optionally targeting a Medium publication by ID.',
    },
    {
        operationId: 'createSlackPublisherConnection',
        rename: { channelId: 'slackChannelId' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Slack bot token and target Slack channel ID stored encrypted at rest.',
    },
    {
        operationId: 'createMisskeyPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance: 'Connects a Misskey server using an access token stored encrypted at rest.',
    },
    {
        operationId: 'createPixelfedPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Pixelfed installation using an access token stored encrypted at rest.',
    },
    {
        operationId: 'createWordPressPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a WordPress site using a username and application password stored encrypted at rest.',
    },
    {
        operationId: 'createHashnodePublisherConnection',
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Hashnode publication using a Personal Access Token stored encrypted at rest.',
    },
    {
        operationId: 'createGhostPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Ghost site using a Custom Integration Admin API key stored encrypted at rest.',
    },
    {
        operationId: 'listDailydevSquads',
        openWorld: true,
        guidance: 'Lists daily.dev squads available to a personal API token.',
    },
    {
        operationId: 'createDailydevPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a daily.dev publisher using a personal API token stored encrypted at rest, optionally targeting one squad.',
    },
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
    {
        operationId: 'createLemmyPublisherConnection',
        rename: {
            instanceUrl: 'lemmyInstanceUrl',
            accessToken: 'lemmyAccessToken',
            communityName: 'lemmyCommunityName',
        },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Lemmy installation and community using an access token stored encrypted at rest.',
    },
    {
        operationId: 'createNostrPublisherConnection',
        rename: { privateKey: 'nostrPrivateKey' },
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Nostr identity using its nsec or hex private key, stored encrypted at rest, and the wss relays Postdot publishes notes to.',
    },
    {
        operationId: 'createThreadsPublisherConnection',
        openWorld: true,
        confirm: true,
        guidance:
            'Connects a Threads account using a long-lived access token stored encrypted at rest.',
    },
]

export const providerAnalyticsReadTools: readonly McpToolEntry[] = [
    { operationId: 'getBlueskyProviderAnalytics' },
    { operationId: 'getDailydevProviderAnalytics' },
    { operationId: 'getDevtoProviderAnalytics' },
    { operationId: 'getFacebookProviderAnalytics' },
    { operationId: 'getInstagramProviderAnalytics' },
    { operationId: 'getMastodonProviderAnalytics' },
    { operationId: 'getXProviderAnalytics' },
    { operationId: 'getLinkedInProviderAnalytics' },
]

export const providerAnalyticsDetailTools: readonly McpToolEntry[] = [
    { operationId: 'getLatestBlueskyProviderAnalytics' },
    { operationId: 'getLatestFacebookProviderAnalytics' },
    { operationId: 'getLatestInstagramProviderAnalytics' },
    { operationId: 'getLatestMastodonProviderAnalytics' },
    { operationId: 'getLatestXProviderAnalytics' },
    { operationId: 'getLatestLinkedInProviderAnalytics' },
    {
        operationId: 'collectXProviderAnalytics',
        openWorld: true,
        confirm: true,
        guidance:
            'Manually collects metered X metrics. The connected application must allow metered reads.',
    },
    { operationId: 'collectLinkedInProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'getLatestDailydevProviderAnalytics' },
    { operationId: 'getLatestDevtoProviderAnalytics' },
    { operationId: 'collectBlueskyProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectFacebookProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectInstagramProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectMastodonProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectDailydevProviderAnalytics', openWorld: true, confirm: true },
    { operationId: 'collectDevtoProviderAnalytics', openWorld: true, confirm: true },
]
