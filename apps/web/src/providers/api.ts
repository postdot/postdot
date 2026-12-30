import { blueskyApi } from './bluesky/api'
import { dailydevApi } from './dailydev/api'
import { devtoApi } from './devto/api'
import { discordApi } from './discord/api'
import { discourseApi } from './discourse/api'
import { facebookApi } from './facebook/api'
import { ghostApi } from './ghost/api'
import { hashnodeApi } from './hashnode/api'
import { instagramApi } from './instagram/api'
import { lemmyApi } from './lemmy/api'
import { linkedinApi } from './linkedin/api'
import { mastodonApi } from './mastodon/api'
import { matrixApi } from './matrix/api'
import { mediumApi } from './medium/api'
import { micropubApi } from './micropub/api'
import { misskeyApi } from './misskey/api'
import { nostrApi } from './nostr/api'
import { pinterestApi } from './pinterest/api'
import { pixelfedApi } from './pixelfed/api'
import { redditApi } from './reddit/api'
import { slackApi } from './slack/api'
import { telegramApi } from './telegram/api'
import { threadsApi } from './threads/api'
import { tiktokApi } from './tiktok/api'
import { wordpressApi } from './wordpress/api'
import { xApi } from './x/api'
import { youtubeApi } from './youtube/api'
export const providerApi = {
    ...dailydevApi,
    ...devtoApi,
    ...ghostApi,
    ...hashnodeApi,
    ...wordpressApi,
    ...telegramApi,
    ...threadsApi,
    ...discordApi,
    ...mastodonApi,
    ...misskeyApi,
    ...pixelfedApi,
    ...redditApi,
    ...mediumApi,
    ...slackApi,
    ...matrixApi,
    ...discourseApi,
    ...pinterestApi,
    ...micropubApi,
    ...xApi,
    ...blueskyApi,
    ...linkedinApi,
    ...facebookApi,
    ...instagramApi,
    ...youtubeApi,
    ...tiktokApi,
    ...lemmyApi,
    ...nostrApi,
}
