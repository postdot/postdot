import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { PublicationDiscordBody } from './publication-body'

export const discordProvider = {
    id: 'discord',
    name: 'Discord',
    suggestedName: 'Discord',
    supportsRemoteRemoval: true,
    supportsRemotePin: true,
    supportsRemoteEdit: true,
    profileLabel: () => m.channel_discord_profile(),
    editor: 'discord',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_channel({
            provider: 'Discord',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: { layout: 'message', accountDriven: true, Body: PublicationDiscordBody },
} as const satisfies ProviderDefinition
