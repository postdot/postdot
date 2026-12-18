import { INSTAGRAM_CAPTION_FOLD_GRAPHEMES, countInstagramCaption } from '@postdot/instagram/text'
import { lazy } from 'react'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { application } from './application'
import Footer from './preview-footer'

const InstagramMediaPreview = lazy(() =>
    import('./media-preview').then(module => ({ default: module.InstagramMediaPreview }))
)

export const instagramProvider = {
    id: 'instagram',
    supportsRemoteRemoval: true,
    remoteRemovalUnsupported: connection =>
        connection?.scopes?.includes('instagram_basic')
            ? undefined
            : m.publication_remote_removal_instagram_login(),
    name: 'Instagram',
    suggestedName: 'Instagram',
    profileLabel: () => m.channel_instagram_profile(),
    editor: 'plain',
    application,
    applicationProvider: 'instagram',
    loadConnection: () => import('./connection'),
    analytics: {
        assistantHistory: true,
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listInstagramProviderAnalytics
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
            { key: 'views', label: () => m.performance_views() },
            { key: 'reach', label: () => m.performance_reach() },
            { key: 'likes', label: () => m.performance_likes() },
            { key: 'comments', label: () => m.performance_comments() },
            { key: 'shares', label: () => m.performance_shares() },
            { key: 'saved', label: () => m.performance_saved() },
            { key: 'total_interactions', label: () => m.performance_interactions() },
        ],
        accountMetrics: [
            { key: 'views', label: () => m.performance_views() },
            { key: 'reach', label: () => m.performance_reach() },
            { key: 'accounts_engaged', label: () => m.performance_accounts_engaged() },
            { key: 'total_interactions', label: () => m.performance_interactions() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestInstagramProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectInstagramProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
        listAccountLatest: async (reader, projectId, channelId) => {
            const read = reader.listInstagramProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, {
                subjectType: 'account',
                postdotEntityType: 'channel',
                postdotEntityId: channelId,
                limit: 30,
            })
        },
        collectAccount: async (reader, projectId, channelId) => {
            const collect = reader.collectInstagramProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId)
        },
        requiresReconnectForInsights: connection =>
            Boolean(
                connection &&
                connection.state === 'active' &&
                !connection.scopes?.includes('instagram_business_manage_insights') &&
                !connection.scopes?.includes('instagram_manage_insights')
            ),
    },
    accountLabel: connection =>
        m.publisher_instagram_account({
            username:
                connection.destination?.name ??
                connection.externalAccountName ??
                connection.externalAccountId,
        }),
    accountDetails: connection =>
        m.publisher_instagram_account_id({
            id: connection.destination?.id ?? connection.externalAccountId,
        }),
    connectionHint: () => m.publisher_instagram_professional_account(),
    preview: {
        layout: 'social',
        accountDriven: false,
        Media: InstagramMediaPreview,
        Footer,
        card: true,
        mediaFirst: true,
        captionAuthor: true,
        text: {
            count: countInstagramCaption,
            unit: 'graphemes',
            foldAt: INSTAGRAM_CAPTION_FOLD_GRAPHEMES,
        },
        gallery: { maxVisible: 10, carousel: true },
        linkCard: 'none',
        footerClassName: 'gap-4 px-3 pb-1 pt-3 text-muted-foreground [&_svg]:size-6',
    },
    comments: {
        textLimit: 2_200,
        maxLength: 2_200,
        countUnit: 'utf16',
        count: text => text.length,
        inspectable: externalId => /^[1-9]\d*$/.test(externalId),
        linkAllowed: () => false,
    },
} as const satisfies ProviderDefinition
