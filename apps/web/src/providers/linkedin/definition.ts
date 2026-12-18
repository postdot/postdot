import { LINKEDIN_FEED_FOLD_GRAPHEMES, countLinkedInText } from '@postdot/linkedin/text'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { quoteField } from '../quote-field'
import { application } from './application'
import Footer from './preview-footer'
import Glyph from './preview-glyph'

export const linkedinProvider = {
    id: 'linkedin',
    fields: [quoteField('linkedin', ['member-post-v5'])],
    // LinkedIn post links name a feed activity, not a person.
    quote: { author: () => null },
    templateUpgrade: {
        revision: 'member-post-v2',
        presetId: 'linkedin',
        loadLabel: () => m.profile_load_latest_linkedin_template(),
    },
    name: 'LinkedIn',
    suggestedName: 'LinkedIn',
    supportsRemoteRemoval: true,
    supportsRemoteEdit: true,
    profileLabel: () => m.channel_linkedin_profile(),
    editor: 'plain',
    application,
    applicationProvider: 'linkedin',
    Glyph,
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        connection.destination?.type === 'organization'
            ? m.publisher_page({
                  account: connection.destination.name ?? connection.destination.id,
              })
            : m.publisher_member({
                  account: connection.externalAccountName ?? connection.externalAccountId,
              }),
    analytics: {
        assistantHistory: true,
        disabledHelp: () => m.performance_linkedin_approval_required(),
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listLinkedInProviderAnalytics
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
            { key: 'impressionCount', label: () => m.performance_views() },
            { key: 'uniqueImpressionsCount', label: () => m.performance_reach() },
            { key: 'likeCount', label: () => m.performance_likes() },
            { key: 'shareCount', label: () => m.performance_shares() },
            { key: 'commentCount', label: () => m.performance_comments() },
            { key: 'clickCount', label: () => m.performance_clicks() },
        ],
        accountMetrics: [
            { key: 'followersCount', label: () => m.performance_followers() },
            { key: 'organicFollowerGain', label: () => m.performance_organic_follower_gain() },
            { key: 'paidFollowerGain', label: () => m.performance_paid_follower_gain() },
            { key: 'impressionCount', label: () => m.performance_views() },
            { key: 'likeCount', label: () => m.performance_likes() },
            { key: 'commentCount', label: () => m.performance_comments() },
            { key: 'shareCount', label: () => m.performance_shares() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestLinkedInProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectLinkedInProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
        listAccountLatest: async (reader, projectId, channelId) => {
            const read = reader.listLinkedInProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, {
                subjectType: 'account',
                postdotEntityType: 'channel',
                postdotEntityId: channelId,
                limit: 30,
            })
        },
        collectAccount: async (reader, projectId, channelId) => {
            const collect = reader.collectLinkedInProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId)
        },
    },
    comments: {
        firstComment: false,
        textLimit: 1250,
        maxLength: 1250,
        countUnit: 'utf16',
        count: text => text.length,
        inspectable: externalId => /^urn:li:(share|ugcPost):\d+$/.test(externalId),
        linkAllowed: () => false,
        disabledHelp: () => m.comments_linkedin_approval_required(),
    },
    preview: {
        layout: 'professional',
        accountDriven: true,
        Footer,
        text: {
            count: countLinkedInText,
            unit: 'graphemes',
            foldAt: LINKEDIN_FEED_FOLD_GRAPHEMES,
        },
        footerClassName: 'gap-1 px-3 pb-2 pt-2 text-[11px] text-muted-foreground',
        gallery: { maxVisible: 4, countOverlay: true },
        linkCard: 'card',
    },
} as const satisfies ProviderDefinition
