import { MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS } from '@postdot/mastodon/contract'
import { readMastodonPoll } from '@postdot/mastodon/poll'
import { countMastodonCharacters } from '@postdot/mastodon/text'

import paths from '@/assets/platform-preview-icons/paths.json'
import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { quoteField, quoteHandle } from '../quote-field'
import { safeSameOrigin } from '../safe-link'
import { threadField } from '../thread-field'
import { mastodonPollDuration } from './poll-format'
import { MastodonPollPreview } from './poll-preview'

export const mastodonProvider = {
    id: 'mastodon',
    quote: {
        author: url =>
            quoteHandle(url, /^\/@([^/]+)\/\d/, true) ??
            quoteHandle(url, /^\/users\/([^/]+)\/statuses\//, true),
        unavailable: (_reason, locale) => m.quote_server_unsupported({}, { locale }),
    },
    name: 'Mastodon',
    suggestedName: 'Mastodon',
    profileLabel: () => m.channel_mastodon_profile(),
    editor: 'plain',
    supportsRemoteRemoval: true,
    supportsRemotePin: true,
    engagementLabel: (action, active) =>
        action === 'like'
            ? active
                ? m.publication_engagement_mastodon_unfavourite()
                : m.publication_engagement_mastodon_favourite()
            : active
              ? m.publication_engagement_mastodon_undo_boost()
              : m.publication_engagement_mastodon_boost(),
    supportsRemoteEdit: true,
    remoteRemovalNote: () => m.publication_remote_removal_mastodon_note(),
    fields: [
        threadField(
            'mastodon',
            ['status-v4', 'status-v5'],
            text => ({
                count: text.length,
                limit: 500,
                unit: 'code_units',
                invalid: !text.trim() || text.length > 500,
            }),
            ['/visibility'],
            MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS
        ),
        quoteField('mastodon', ['status-v5']),
        {
            kind: 'provider:mastodon:poll',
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
                    execution.contractId === 'mastodon' &&
                    'revision' in execution &&
                    ['status-v3', 'status-v4', 'status-v5'].includes(String(execution.revision))
                )
            },
            loadControl: () =>
                import('./poll-control').then(module => ({ default: module.MastodonPollControl })),
            summarize: value => {
                const poll = readMastodonPoll(value)
                return poll
                    ? [
                          ...poll.options.map((option, index) => `${index + 1}. ${option}`),
                          m.poll_closes_after({ duration: mastodonPollDuration(poll.expiresIn) }),
                          ...(poll.multiple ? [m.poll_multiple()] : []),
                          ...(poll.hideTotals ? [m.poll_hide_totals()] : []),
                      ].join('\n')
                    : '-'
            },
        },
    ],
    validationMessages: {
        // The thread rule says what to choose, beside the Visibility field it is about.
        'mastodon.thread_visibility': () => m.mastodon_thread_visibility(),
    },
    fieldLabels: {
        '/visibility': locale => m.mastodon_field_visibility({}, { locale }),
        '/sensitive': locale => m.mastodon_field_sensitive({}, { locale }),
        '/spoilerText': locale => m.mastodon_field_content_warning({}, { locale }),
        '/language': locale => m.profile_field_language({}, { locale }),
        '/quoteApprovalPolicy': locale => m.quote_approval_policy({}, { locale }),
    },
    optionLabels: {
        '/visibility': {
            public: locale => m.mastodon_visibility_public({}, { locale }),
            unlisted: locale => m.mastodon_visibility_unlisted({}, { locale }),
            private: locale => m.mastodon_visibility_private({}, { locale }),
            direct: locale => m.mastodon_visibility_direct({}, { locale }),
        },
        '/quoteApprovalPolicy': {
            public: locale => m.quote_policy_public({}, { locale }),
            followers: locale => m.quote_policy_followers({}, { locale }),
            nobody: locale => m.quote_policy_nobody({}, { locale }),
        },
    },
    glyphs: {
        reply: paths.mastodon_reply,
        repost: paths.mastodon_repost,
        like: paths.mastodon_like,
        share: paths.mastodon_share,
    },
    analytics: {
        assistantHistory: true,
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listMastodonProviderAnalytics
            if (!read) throw new Error('Provider analytics history reader is unavailable')
            return read(projectId, {
                subjectType: 'content',
                postdotEntityType: 'publication',
                postdotEntityId: publicationId,
                metricName,
                cursor,
                ...range,
                limit: 100,
            })
        },
        legacyProfileIdentity: false,
        metrics: [
            { key: 'favourites_count', label: () => m.performance_favourites() },
            { key: 'reblogs_count', label: () => m.performance_boosts() },
            { key: 'replies_count', label: () => m.performance_replies() },
        ],
        accountMetrics: [
            { key: 'followers_count', label: () => m.performance_followers() },
            { key: 'following_count', label: () => m.performance_following() },
            { key: 'statuses_count', label: () => m.performance_posts() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestMastodonProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectMastodonProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
        listAccountLatest: async (reader, projectId, channelId) => {
            const read = reader.listMastodonProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, {
                subjectType: 'account',
                postdotEntityType: 'channel',
                postdotEntityId: channelId,
                limit: 30,
            })
        },
        collectAccount: async (reader, projectId, channelId) => {
            const collect = reader.collectMastodonProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId)
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Mastodon',
            account:
                connection.destination?.name ??
                connection.externalAccountName ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'social',
        accountDriven: true,
        mosaic: 'tight',
        Poll: MastodonPollPreview,
        text: { count: countMastodonCharacters, unit: 'graphemes' },
        menu: 'none',
        mediaClassName: 'rounded-lg',
        gallery: { maxVisible: 4 },
        linkCard: 'card',
    },
    comments: {
        countUnit: 'utf16',
        inspectable: (externalId: string, externalUrl: string | null) => Boolean(externalUrl),
        textLimit: 500,
        maxLength: 500,
        count: (text: string) => text.length,
        linkAllowed: (url: string, origin: string | null) => safeSameOrigin(url, origin),
    },
} as const satisfies ProviderDefinition
