import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import Glyph from '../linkedin/preview-glyph'
import { application } from './application'
import Footer from './preview-footer'

export const facebookProvider = {
    id: 'facebook',
    name: 'Facebook',
    suggestedName: 'Facebook',
    supportsRemoteRemoval: true,
    supportsRemoteEdit: true,
    remoteRemovalNote: () => m.publication_facebook_removal_note(),
    profileLabel: () => m.provider_apps_provider_facebook(),
    editor: 'plain',
    application,
    applicationProvider: 'facebook',
    Glyph,
    loadConnection: () => import('./connection'),
    analytics: {
        assistantHistory: true,
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listFacebookProviderAnalytics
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
            { key: 'post_media_view', label: () => m.performance_views() },
            { key: 'post_total_media_view_unique', label: () => m.performance_reach() },
            { key: 'post_reactions_by_type_total', label: () => m.performance_reactions() },
            { key: 'post_clicks', label: () => m.performance_clicks() },
        ],
        accountMetrics: [
            { key: 'page_follows', label: () => m.performance_followers() },
            { key: 'page_media_view', label: () => m.performance_views() },
            { key: 'page_views_total', label: () => m.performance_page_views() },
            { key: 'page_post_engagements', label: () => m.performance_engagements() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestFacebookProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectFacebookProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
        listAccountLatest: async (reader, projectId, channelId) => {
            const read = reader.listFacebookProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, {
                subjectType: 'account',
                postdotEntityType: 'channel',
                postdotEntityId: channelId,
                limit: 30,
            })
        },
        collectAccount: async (reader, projectId, channelId) => {
            const collect = reader.collectFacebookProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId)
        },
        requiresReconnectForInsights: connection =>
            Boolean(
                connection &&
                connection.state === 'active' &&
                !connection.scopes?.includes('read_insights')
            ),
    },
    accountLabel: connection =>
        m.publisher_facebook_page({
            account:
                connection.destination?.name ??
                connection.externalAccountName ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.facebook,
        Footer,
        footerClassName: 'gap-6 px-4 pb-3 pt-3 text-sm font-semibold [&_svg]:size-5',
    },
    comments: {
        textLimit: 8_000,
        maxLength: 8_000,
        countUnit: 'utf16',
        count: text => text.length,
        inspectable: externalId => /^[1-9]\d*_[1-9]\d*$/.test(externalId),
        linkAllowed: url => {
            try {
                const parsed = new URL(url)
                return (
                    parsed.protocol === 'https:' &&
                    ['www.facebook.com', 'facebook.com', 'm.facebook.com'].includes(parsed.hostname)
                )
            } catch {
                return false
            }
        },
    },
} as const satisfies ProviderDefinition
