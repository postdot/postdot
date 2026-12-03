import { blueskyEngagement } from './bluesky/engagement'
import type { ProviderEngagement } from './engagement-contract'
import { facebookEngagement } from './facebook/engagement'
import { instagramEngagement } from './instagram/engagement'
import { mastodonEngagement } from './mastodon/engagement'

const installedEngagement: readonly ProviderEngagement[] = [
    blueskyEngagement,
    mastodonEngagement,
    facebookEngagement,
    instagramEngagement,
]

export function providerEngagement(id: string) {
    return installedEngagement.find(provider => provider.id === id)
}

export type { SessionOverrides } from './bluesky/credential-session'
