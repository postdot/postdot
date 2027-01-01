import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const slackProvider = {
    id: 'slack',
    name: 'Slack',
    suggestedName: 'Slack',
    validationMessages: {
        'slack.text_blank': () => m.editor_field_slack_text_blank(),
        'slack.unfurl_links_invalid': () => m.editor_field_slack_unfurl_links(),
    },
    fieldLabels: {
        '/unfurlLinks': locale => m.slack_field_unfurl_links_label({}, { locale }),
    },
    profileLabel: () => m.channel_slack_profile(),
    editor: 'plain',
    connectionFields: {
        botToken: { label: m.provider_slack_bot_token, help: m.provider_slack_bot_token_help },
        channelId: { label: m.provider_slack_channel_id, help: m.provider_slack_channel_help },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_channel({
            provider: 'Slack',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: postLooks.slack,
} as const satisfies ProviderDefinition
