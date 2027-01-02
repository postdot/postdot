import { readMisskeyPoll } from '@postdot/misskey'
import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { misskeyPollDuration } from './poll-format'
import { MisskeyPollPreview } from './poll-preview'
import { MisskeyLocalOnlyBadge } from './preview-metadata'

export const misskeyProvider = {
    id: 'misskey',
    name: 'Misskey',
    suggestedName: 'Misskey',
    validationMessages: {
        'misskey.cw_invalid': () => m.editor_field_misskey_content_warning(),
        'misskey.local_only_invalid': () => m.editor_field_misskey_local_only(),
        'misskey.text_blank': () => m.editor_field_misskey_text_blank(),
        'misskey.visibility_invalid': () => m.editor_field_misskey_visibility(),
        'misskey.poll_invalid': () => m.misskey_poll_invalid(),
    },
    fieldLabels: {
        '/visibility': locale => m.misskey_field_visibility_label({}, { locale }),
        '/cw': locale => m.misskey_field_cw_label({}, { locale }),
        '/localOnly': locale => m.misskey_field_local_only_label({}, { locale }),
        '/poll': locale => m.poll_title({}, { locale }),
    },
    optionLabels: {
        '/visibility': {
            public: locale => m.misskey_visibility_public({}, { locale }),
            home: locale => m.misskey_visibility_home({}, { locale }),
            followers: locale => m.misskey_visibility_followers({}, { locale }),
        },
    },
    fields: [
        {
            kind: 'provider:misskey:poll',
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
                    execution.contractId === 'misskey' &&
                    'revision' in execution &&
                    execution.revision === 'note-v1'
                )
            },
            loadControl: () =>
                import('./poll-control').then(module => ({ default: module.MisskeyPollControl })),
            summarize: value => {
                const poll = readMisskeyPoll(value)
                return poll
                    ? [
                          ...poll.choices.map((choice, index) => `${index + 1}. ${choice}`),
                          ...(poll.expiredAfter !== undefined
                              ? [
                                    m.poll_closes_after({
                                        duration: misskeyPollDuration(poll.expiredAfter),
                                    }),
                                ]
                              : []),
                          ...(poll.multiple ? [m.poll_multiple()] : []),
                      ].join('\n')
                    : '-'
            },
        },
    ],
    profileLabel: () => m.channel_misskey_profile(),
    editor: 'plain',
    connectionFields: {
        siteUrl: { label: m.provider_misskey_site_url, help: m.provider_misskey_site_url_help },
        accessToken: {
            label: m.provider_misskey_access_token,
            help: m.provider_misskey_access_token_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Misskey',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.misskey,
        Poll: MisskeyPollPreview,
        BeforeTitle: MisskeyLocalOnlyBadge,
    },
} as const satisfies ProviderDefinition
