import { blueskyEngagement } from './bluesky/engagement'
import type { ProviderEngagement } from './engagement-contract'
import { facebookEngagement } from './facebook/engagement'
import { instagramEngagement } from './instagram/engagement'
import { linkedInReplies } from './linkedin/replies'
import { mastodonEngagement } from './mastodon/engagement'
import { xReplies } from './x/replies'

const installedEngagement: readonly ProviderEngagement[] = [
    blueskyEngagement,
    mastodonEngagement,
    facebookEngagement,
    instagramEngagement,
    xReplies,
    linkedInReplies,
]

export function providerEngagement(id: string) {
    return installedEngagement.find(provider => provider.id === id)
}

export type { SessionOverrides } from './bluesky/credential-session'
