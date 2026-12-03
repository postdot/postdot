import { blueskyPlatformEngagement } from './bluesky/post-engagement'
import { discordPlatformEngagement } from './discord/post-engagement'
import { mastodonPlatformEngagement } from './mastodon/post-engagement'
import { telegramPlatformReaction } from './telegram/post-engagement'
import { xPlatformEngagement } from './x/engagement'

const shared = [
    blueskyPlatformEngagement,
    discordPlatformEngagement,
    mastodonPlatformEngagement,
    xPlatformEngagement,
]
const installed = {
    like: [...shared.map(factory => factory('like')), telegramPlatformReaction],
    repost: shared.map(factory => factory('repost')),
}

export function providerPostEngagement(action: keyof typeof installed, id: string) {
    return installed[action].find(provider => provider.id === id)
}
