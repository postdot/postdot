import { blueskyEdit } from './bluesky/edit'
import { dailydevEdit } from './dailydev/edit'
import { devtoEdit } from './devto/edit'
import { discordEdit } from './discord/edit'
import type { ProviderEdit } from './edit-contract'
import { facebookEdit } from './facebook/edit'
import { linkedinEdit } from './linkedin/edit'
import { mastodonEdit } from './mastodon/edit'
import { telegramEdit } from './telegram/edit'

const installedEdits: readonly ProviderEdit[] = [
    blueskyEdit,
    mastodonEdit,
    dailydevEdit,
    devtoEdit,
    discordEdit,
    telegramEdit,
    linkedinEdit,
    facebookEdit,
]

export function providerEdit(id: string) {
    return installedEdits.find(provider => provider.id === id)
}
