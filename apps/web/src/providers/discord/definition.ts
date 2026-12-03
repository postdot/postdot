import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { PublicationDiscordBody } from './publication-body'

export const discordProvider = {
    id: 'discord',
    name: 'Discord',
    suggestedName: 'Discord',
    supportsRemoteRemoval: true,
    supportsRemotePin: true,
    engagementLabel: (action, active) =>
        action === 'like'
            ? active
                ? m.publication_engagement_remove_thumbs_up()
                : m.publication_engagement_react_thumbs_up()
            : m.publication_engagement_discord_publish(),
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
    preview: {
        layout: 'message',
        accountDriven: true,
        Body: PublicationDiscordBody,
        mediaClassName: 'max-w-[400px] rounded-lg',
    },
} as const satisfies ProviderDefinition
