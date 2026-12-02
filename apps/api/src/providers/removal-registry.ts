import { blueskyRemoval } from './bluesky/removal'
import { discordRemoval } from './discord/removal'
import { facebookRemoval } from './facebook/removal'
import { linkedinRemoval } from './linkedin/removal'
import { mastodonRemoval } from './mastodon/removal'
import type { ProviderRemoval } from './removal-contract'
import { telegramRemoval } from './telegram/removal'
import { xRemoval } from './x/removal'

const installedRemovals: readonly ProviderRemoval[] = [
    mastodonRemoval,
    xRemoval,
    blueskyRemoval,
    discordRemoval,
    facebookRemoval,
    linkedinRemoval,
    telegramRemoval,
]

export function providerRemoval(id: string | undefined): ProviderRemoval | undefined {
    if (!id) return undefined
    return installedRemovals.find(provider => provider.id === id)
}

export function providerSupportsRemoteRemoval(id: string | undefined): boolean {
    return providerRemoval(id)?.supportsRemoteRemoval === true
}
