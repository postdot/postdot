import { blueskyApi } from './bluesky/api'
import { devtoApi } from './devto/api'
import { discordApi } from './discord/api'
import { facebookApi } from './facebook/api'
import { ghostApi } from './ghost/api'
import { hashnodeApi } from './hashnode/api'
import { instagramApi } from './instagram/api'
import { linkedinApi } from './linkedin/api'
import { mastodonApi } from './mastodon/api'
import { telegramApi } from './telegram/api'
import { wordpressApi } from './wordpress/api'
import { xApi } from './x/api'
import { youtubeApi } from './youtube/api'
export const providerApi = {
    ...devtoApi,
    ...ghostApi,
    ...hashnodeApi,
    ...wordpressApi,
    ...telegramApi,
    ...discordApi,
    ...mastodonApi,
    ...xApi,
    ...blueskyApi,
    ...linkedinApi,
    ...facebookApi,
    ...instagramApi,
    ...youtubeApi,
}
