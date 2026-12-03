import { blueskyPlatformPin } from './bluesky/pin'
import { discordPlatformPin } from './discord/pin'
import { mastodonPlatformPin } from './mastodon/pin'
import type { ProviderPin } from './pin-contract'
import { telegramPlatformPin } from './telegram/pin'

const installedPins: readonly ProviderPin[] = [
    mastodonPlatformPin,
    blueskyPlatformPin,
    discordPlatformPin,
    telegramPlatformPin,
]

export function providerPin(id: string) {
    return installedPins.find(provider => provider.id === id)
}
