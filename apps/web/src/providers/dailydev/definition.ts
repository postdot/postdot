import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const dailydevProvider = {
    id: 'dailydev',
    supportsRemoteRemoval: true,
    supportsRemoteEdit: true,
    projectRemoteEdit: (content, edit) => ({
        ...content,
        ...(edit.title === undefined ? {} : { title: edit.title }),
        ...(edit.text === undefined ? {} : { content: edit.text }),
    }),
    validationMessages: {
        'dailydev.post_kind_required': () => m.editor_field_dailydev_post_kind_required(),
        'dailydev.post_kind_conflict': () => m.editor_field_dailydev_post_kind_conflict(),
        'dailydev.url_invalid': () => m.editor_field_dailydev_url_invalid(),
        'dailydev.link_field_conflict': () => m.editor_field_dailydev_link_field_conflict(),
        'dailydev.written_field_conflict': () => m.editor_field_dailydev_written_field_conflict(),
        'dailydev.text_blank': () => m.editor_field_dailydev_text_blank(),
    },
    fieldLabels: {
        '/url': locale => m.dailydev_field_url({}, { locale }),
        '/commentary': locale => m.dailydev_field_commentary({}, { locale }),
    },
    name: 'daily.dev',
    suggestedName: 'daily.dev',
    profileLabel: () => m.channel_dailydev_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    analytics: {
        assistantHistory: true,
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listDailydevProviderAnalytics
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
        legacyProfileIdentity: true,
        metrics: [
            { key: 'impressions', label: () => m.performance_views() },
            { key: 'reach', label: () => m.performance_reach() },
            { key: 'clicks', label: () => m.performance_clicks() },
            { key: 'upvotes', label: () => m.performance_likes() },
            { key: 'comments', label: () => m.performance_comments() },
            { key: 'bookmarks', label: () => m.performance_bookmarks() },
            { key: 'shares', label: () => m.performance_shares() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestDailydevProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectDailydevProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'daily.dev',
            account:
                connection.destination?.name ??
                connection.externalAccountName ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.dailydev,
    },
    comments: {
        readOnly: true,
        textLimit: 0,
        maxLength: 0,
        countUnit: 'utf16',
        count: text => text.length,
        inspectable: externalId => /^[A-Za-z0-9_-]{1,128}$/.test(externalId),
        linkAllowed: url => {
            try {
                const parsed = new URL(url)
                return (
                    parsed.protocol === 'https:' &&
                    (parsed.hostname === 'daily.dev' || parsed.hostname === 'app.daily.dev')
                )
            } catch {
                return false
            }
        },
    },
} as const satisfies ProviderDefinition
