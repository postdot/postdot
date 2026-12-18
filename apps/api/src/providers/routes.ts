import type { CustomHttpFetcher } from '@postdot/custom-http'
import type { createManualStore, AccessStore } from '@postdot/db'
import type { DevtoFetcher } from '@postdot/devto'
import type { DiscordFetcher } from '@postdot/discord'
import type { DiscourseFetcher } from '@postdot/discourse'
import type { GhostFetcher } from '@postdot/ghost'
import type { HashnodeFetcher } from '@postdot/hashnode'
import type { LemmyFetcher } from '@postdot/lemmy'
import type { MastodonFetcher } from '@postdot/mastodon'
import type { MatrixFetcher } from '@postdot/matrix'
import type { MediumFetcher } from '@postdot/medium'
import type { MicropubFetcher } from '@postdot/micropub'
import type { MisskeyFetcher } from '@postdot/misskey'
import type { NostrPublisherOptions } from '@postdot/nostr'
import type { PinterestFetcher } from '@postdot/pinterest'
import type { PixelfedFetcher } from '@postdot/pixelfed'
import type { RedditFetcher } from '@postdot/reddit'
import type { SlackFetcher } from '@postdot/slack'
import type { TelegramFetcher } from '@postdot/telegram'
import type { ThreadsFetcher } from '@postdot/threads'
import type { TikTokFetcher } from '@postdot/tiktok'
import type { WordPressFetcher } from '@postdot/wordpress'
import type { Logger } from 'pino'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../plugins/auth'
import { registerBlueskyPublisherRoutes } from './bluesky/routes'
import { registerDevtoPublisherRoutes } from './devto/routes'
import { registerDiscordPublisherRoutes } from './discord/routes'
import { registerDiscoursePublisherRoutes } from './discourse/routes'
import { registerFacebookPublisherRoutes } from './facebook/routes'
import { registerGhostPublisherRoutes } from './ghost/routes'
import { registerHashnodePublisherRoutes } from './hashnode/routes'
import { registerInstagramPublisherRoutes } from './instagram/routes'
import { registerLemmyPublisherRoutes } from './lemmy/routes'
import { registerLinkedInPublisherRoutes } from './linkedin/routes'
import { registerMastodonPublisherRoutes } from './mastodon/routes'
import { registerMatrixPublisherRoutes } from './matrix/routes'
import { registerMediumPublisherRoutes } from './medium/routes'
import { registerMicropubPublisherRoutes } from './micropub/routes'
import { registerMisskeyPublisherRoutes } from './misskey/routes'
import { registerNostrPublisherRoutes } from './nostr/routes'
import { registerPinterestPublisherRoutes } from './pinterest/routes'
import { registerPixelfedPublisherRoutes } from './pixelfed/routes'
import { registerRedditPublisherRoutes } from './reddit/routes'
import { registerSlackPublisherRoutes } from './slack/routes'
import { registerTelegramPublisherRoutes } from './telegram/routes'
import { registerThreadsPublisherRoutes } from './threads/routes'
import { registerTikTokPublisherRoutes } from './tiktok/routes'
import { registerWordPressPublisherRoutes } from './wordpress/routes'
import { registerXPublisherRoutes } from './x/routes'
import { registerYouTubePublisherRoutes } from './youtube/routes'
export interface ProviderConnectionFetchers {
    readonly mastodonFetcher?: MastodonFetcher
    readonly misskeyFetcher?: MisskeyFetcher
    /** Outbound reads the composer makes through a channel's own connection. */
    readonly composerFetcher?: CustomHttpFetcher
    readonly nostrPublisherOptions?: NostrPublisherOptions
    readonly pixelfedFetcher?: PixelfedFetcher
    readonly redditFetcher?: RedditFetcher
    readonly mediumFetcher?: MediumFetcher
    readonly slackFetcher?: SlackFetcher
    readonly matrixFetcher?: MatrixFetcher
    readonly discourseFetcher?: DiscourseFetcher
    readonly lemmyFetcher?: LemmyFetcher
    readonly pinterestFetcher?: PinterestFetcher
    readonly micropubFetcher?: MicropubFetcher
    readonly discordFetcher?: DiscordFetcher
    readonly telegramFetcher?: TelegramFetcher
    readonly devtoFetcher?: DevtoFetcher
    readonly ghostFetcher?: GhostFetcher
    readonly hashnodeFetcher?: HashnodeFetcher
    readonly wordpressFetcher?: WordPressFetcher
    readonly threadsFetcher?: ThreadsFetcher
    readonly tiktokFetcher?: TikTokFetcher
}

export interface ProviderConnectionRouteOptions extends ProviderConnectionFetchers {
    readonly channels: Pick<ReturnType<typeof createManualStore>, 'listChannels'>
    readonly canManageChannel: (
        projectId: string,
        channelId: string,
        userId: string
    ) => Promise<boolean>
    readonly access: AccessStore
    readonly logger?: Logger
    readonly onWorkScheduled?: () => void
}
export function registerProviderPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: ProviderConnectionRouteOptions
) {
    const registered = registerMediumPublisherRoutes(
        registerRedditPublisherRoutes(
            registerThreadsPublisherRoutes(
                registerTikTokPublisherRoutes(
                    registerXPublisherRoutes(
                        registerPinterestPublisherRoutes(
                            registerMicropubPublisherRoutes(
                                registerDiscoursePublisherRoutes(
                                    registerMatrixPublisherRoutes(
                                        registerSlackPublisherRoutes(
                                            registerMisskeyPublisherRoutes(
                                                registerWordPressPublisherRoutes(
                                                    registerHashnodePublisherRoutes(
                                                        registerGhostPublisherRoutes(
                                                            registerMastodonPublisherRoutes(
                                                                registerDiscordPublisherRoutes(
                                                                    registerDevtoPublisherRoutes(
                                                                        registerBlueskyPublisherRoutes(
                                                                            registerTelegramPublisherRoutes(
                                                                                registerLinkedInPublisherRoutes(
                                                                                    registerInstagramPublisherRoutes(
                                                                                        registerFacebookPublisherRoutes(
                                                                                            registerYouTubePublisherRoutes(
                                                                                                app,
                                                                                                publisher,
                                                                                                options
                                                                                            ),
                                                                                            publisher,
                                                                                            options
                                                                                        ),
                                                                                        publisher,
                                                                                        options
                                                                                    ),
                                                                                    publisher,
                                                                                    options
                                                                                ),
                                                                                publisher,
                                                                                options
                                                                            ),
                                                                            publisher,
                                                                            options
                                                                        ),
                                                                        publisher,
                                                                        options
                                                                    ),
                                                                    publisher,
                                                                    options
                                                                ),
                                                                publisher,
                                                                options
                                                            ),
                                                            publisher,
                                                            options
                                                        ),
                                                        publisher,
                                                        options
                                                    ),
                                                    publisher,
                                                    options
                                                ),
                                                publisher,
                                                options
                                            ),
                                            publisher,
                                            options
                                        ),
                                        publisher,
                                        options
                                    ),
                                    publisher,
                                    options
                                ),
                                publisher,
                                options
                            ),
                            publisher,
                            options
                        ),
                        publisher,
                        options
                    ),
                    publisher,
                    options
                ),
                publisher,
                options
            ),
            publisher,
            options
        ),
        publisher,
        options
    )
    return registerNostrPublisherRoutes(
        registerLemmyPublisherRoutes(
            registerPixelfedPublisherRoutes(registered, publisher, options),
            publisher,
            options
        ),
        publisher,
        options
    )
}
