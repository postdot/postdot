import { readDiscordPoll } from '@postdot/discord'
import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { discordPollDuration } from './poll-format'
import { DiscordPollPreview } from './poll-preview'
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
    fields: [
        {
            kind: 'provider:discord:poll',
            path: '/poll',
            label: locale => m.poll_title({}, { locale }),
            supports: (profile: unknown) => {
                if (typeof profile !== 'object' || profile === null || !('execution' in profile))
                    return false
                const execution = profile.execution
                return (
                    typeof execution === 'object' &&
                    execution !== null &&
                    'kind' in execution &&
                    execution.kind === 'built_in' &&
                    'contractId' in execution &&
                    execution.contractId === 'discord' &&
                    'revision' in execution &&
                    execution.revision === 'message-v2'
                )
            },
            loadControl: () =>
                import('./poll-control').then(module => ({ default: module.DiscordPollControl })),
            summarize: value => {
                const poll = readDiscordPoll(value)
                return poll
                    ? [
                          poll.question,
                          ...poll.answers.map((answer, index) => `${index + 1}. ${answer}`),
                          m.poll_closes_after({
                              duration: discordPollDuration(poll.durationHours),
                          }),
                          ...(poll.allowMultiselect ? [m.poll_multiple()] : []),
                      ].join('\n')
                    : '-'
            },
        },
    ],
    fieldLabels: {
        '/poll': locale => m.poll_title({}, { locale }),
    },
    connectionFields: {
        botToken: { label: m.provider_bot_token, help: m.provider_discord_token_help },
        channelId: { label: m.provider_discord_channel_id, help: m.provider_discord_channel_help },
    },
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
        ...postLooks.discord,
        Body: PublicationDiscordBody,
        Poll: DiscordPollPreview,
        mediaClassName: 'max-w-[400px] rounded-lg',
    },
} as const satisfies ProviderDefinition
