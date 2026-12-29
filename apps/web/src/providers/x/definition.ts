import { postLooks } from '@postdot/post-look'
import { X_MAX_IMAGES, X_QUOTE_REVISIONS, X_THREAD_REVISIONS } from '@postdot/x/contract'
import {
    X_MAX_WEIGHTED_POST_LENGTH,
    X_TEXT_COUNTING_ALGORITHM,
    parseXPostText,
} from '@postdot/x/text'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { quoteField, quoteHandle } from '../quote-field'
import { threadField } from '../thread-field'
import { application } from './application'
import Footer from './preview-footer'
import { XWeightedTextCount } from './text-count'

export const xProvider = {
    id: 'x',
    fields: [
        threadField(
            'x',
            X_THREAD_REVISIONS,
            text => {
                const result = parseXPostText(text)
                return {
                    count: result.weightedLength,
                    limit: X_MAX_WEIGHTED_POST_LENGTH,
                    unit: 'weighted',
                    invalid:
                        !text.trim() ||
                        !result.valid ||
                        result.weightedLength === null ||
                        result.weightedLength > X_MAX_WEIGHTED_POST_LENGTH,
                }
            },
            [],
            X_MAX_IMAGES
        ),
        quoteField('x', X_QUOTE_REVISIONS),
    ],
    quote: {
        author: url => quoteHandle(url, /^\/(?!i\/)([A-Za-z0-9_]{1,15})\/status/),
        // X removed quotes from its self-serve API plans; the X application opts in.
        unavailable: (_reason, locale) => m.quote_x_plan_unavailable({}, { locale }),
    },
    name: 'X',
    suggestedName: 'X.com',
    profileLabel: () => m.channel_x_profile(),
    editor: 'plain',
    fieldLabels: {
        '/madeWithAi': locale => m.tiktok_field_is_aigc_label({}, { locale }),
    },
    supportsRemoteRemoval: true,
    application,
    applicationProvider: 'x',
    text: {
        algorithm: X_TEXT_COUNTING_ALGORITHM,
        parse: parseXPostText,
        Count: XWeightedTextCount,
    },
    legacyText: {
        bindingId: 'text',
        maxWeightedLength: X_MAX_WEIGHTED_POST_LENGTH,
        weightedLengthAlgorithm: X_TEXT_COUNTING_ALGORITHM,
    },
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
        disabledHelp: () => m.performance_x_metered_reads_required(),
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listXProviderAnalytics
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
            { key: 'impression_count', label: () => m.performance_views() },
            { key: 'like_count', label: () => m.performance_likes() },
            { key: 'reply_count', label: () => m.performance_comments() },
            { key: 'retweet_count', label: () => m.performance_shares() },
            { key: 'quote_count', label: () => m.performance_quotes() },
            { key: 'bookmark_count', label: () => m.performance_saved() },
            { key: 'url_link_clicks', label: () => m.performance_clicks() },
        ],
        accountMetrics: [
            { key: 'followers_count', label: () => m.performance_followers() },
            { key: 'following_count', label: () => m.performance_following() },
            { key: 'tweet_count', label: () => m.performance_posts() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestXProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectXProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
        listAccountLatest: async (reader, projectId, channelId) => {
            const read = reader.listXProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, {
                subjectType: 'account',
                postdotEntityType: 'channel',
                postdotEntityId: channelId,
                limit: 30,
            })
        },
        collectAccount: async (reader, projectId, channelId) => {
            const collect = reader.collectXProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId)
        },
    },
    comments: {
        textLimit: X_MAX_WEIGHTED_POST_LENGTH,
        maxLength: 10_000,
        countUnit: 'weighted',
        count: text => parseXPostText(text).weightedLength ?? text.length,
        inspectable: externalId => /^\d{1,19}$/.test(externalId),
        linkAllowed: url => {
            try {
                const parsed = new URL(url)
                return parsed.protocol === 'https:' && parsed.hostname === 'x.com'
            } catch {
                return false
            }
        },
        disabledHelp: () => m.comments_x_metered_reads_required(),
        viewHelp: () => m.comments_x_recent_window(),
    },
    preview: {
        ...postLooks.x,
        Footer,
        mediaClassName: 'rounded-2xl border border-[#cfd9de] dark:border-[#2f3336]',
    },
} as const satisfies ProviderDefinition
