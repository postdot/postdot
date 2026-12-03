import { blueskyPlatformEngagement } from './bluesky/post-engagement'
import { discordPlatformEngagement } from './discord/post-engagement'
import { linkedinPlatformReaction } from './linkedin/post-engagement'
import { mastodonPlatformEngagement } from './mastodon/post-engagement'
import { telegramPlatformEngagement } from './telegram/post-engagement'
import { xPlatformEngagement } from './x/engagement'

const shared = [
    blueskyPlatformEngagement,
    discordPlatformEngagement,
    mastodonPlatformEngagement,
    xPlatformEngagement,
    telegramPlatformEngagement,
]
const installed = {
    like: [...shared.map(factory => factory('like')), linkedinPlatformReaction],
    repost: shared.map(factory => factory('repost')),
}

export function providerPostEngagement(action: keyof typeof installed, id: string) {
    return installed[action].find(provider => provider.id === id)
}
