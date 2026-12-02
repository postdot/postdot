import { blueskyRemoval } from './bluesky/removal'
import { mastodonRemoval } from './mastodon/removal'
import type { ProviderRemoval } from './removal-contract'
import { xRemoval } from './x/removal'

const installedRemovals: readonly ProviderRemoval[] = [
    mastodonRemoval,
    xRemoval,
    blueskyRemoval,
]

export function providerRemoval(id: string | undefined): ProviderRemoval | undefined {
    if (!id) return undefined
    return installedRemovals.find(provider => provider.id === id)
}

export function providerSupportsRemoteRemoval(id: string | undefined): boolean {
    return providerRemoval(id)?.supportsRemoteRemoval === true
}
