import {
    BLUESKY_MAX_IMAGES,
    BLUESKY_QUOTE_REVISIONS,
    BLUESKY_THREAD_REVISIONS,
} from '@postdot/bluesky/contract'
import { BLUESKY_EDIT_WINDOW_MS } from '@postdot/bluesky/edit-rules'
import { blueskyGlyphs, postLooks } from '@postdot/post-look'
import { lazy } from 'react'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { quoteField, quoteHandle } from '../quote-field'
import { safeSameOrigin } from '../safe-link'
import { threadField } from '../thread-field'
import { application } from './application'

const BlueskyLinkMediaPreview = lazy(() =>
    import('./link-preview').then(module => ({ default: module.BlueskyLinkMediaPreview }))
)

export const blueskyProvider = {
    id: 'bluesky',
    threadReceiptNeedsCid: true,
    quote: { author: url => quoteHandle(url, /^\/profile\/([^/]+)\/post\//) },
    supportsRemoteRemoval: true,
    supportsRemotePin: true,
    supportsRemoteEdit: true,
    remoteEditOnce: {
        withinMs: BLUESKY_EDIT_WINDOW_MS,
        closed: () => m.publication_edit_once_closed_hint({ platform: 'Bluesky' }),
    },
    fields: [
        threadField(
            'bluesky',
            BLUESKY_THREAD_REVISIONS,
            text => {
                const count = [
                    ...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
                ].length
                return {
                    count,
                    limit: 300,
                    unit: 'graphemes',
                    invalid: !text.trim() || count > 300 || text.length > 3000,
                }
            },
            [],
            BLUESKY_MAX_IMAGES
        ),
        quoteField('bluesky', BLUESKY_QUOTE_REVISIONS),
        {
            kind: 'provider:bluesky:external',
            path: '/external',
            label: locale => m.bluesky_link_card({}, { locale }),
            supports: (profile: unknown) => {
                if (!profile || typeof profile !== 'object' || !('execution' in profile))
                    return false
                const execution = profile.execution as Record<string, unknown> | null
                return (
                    execution?.kind === 'built_in' &&
                    execution.contractId === 'bluesky' &&
                    ['post-v3', ...BLUESKY_THREAD_REVISIONS].includes(String(execution.revision))
                )
            },
            loadControl: () =>
                import('./link-control').then(module => ({ default: module.BlueskyLinkControl })),
            summarize: value =>
                value &&
                typeof value === 'object' &&
                'uri' in value &&
                typeof value.uri === 'string'
                    ? value.uri
                    : '',
        },
    ],
    name: 'Bluesky',
    suggestedName: 'Bluesky',
    profileLabel: () => m.channel_bluesky_profile(),
    editor: 'plain',
    application,
    applicationProvider: 'bluesky',
    glyphs: blueskyGlyphs,
    analytics: {
        assistantHistory: true,
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listBlueskyProviderAnalytics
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
            { key: 'likeCount', label: () => m.performance_likes() },
            { key: 'replyCount', label: () => m.performance_replies() },
            { key: 'repostCount', label: () => m.performance_reposts() },
            { key: 'quoteCount', label: () => m.performance_quotes() },
            { key: 'bookmarkCount', label: () => m.performance_bookmarks() },
        ],
        accountMetrics: [
            { key: 'followersCount', label: () => m.performance_followers() },
            { key: 'followsCount', label: () => m.performance_following() },
            { key: 'postsCount', label: () => m.performance_posts() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestBlueskyProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectBlueskyProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
        listAccountLatest: async (reader, projectId, channelId) => {
            const read = reader.listBlueskyProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, {
                subjectType: 'account',
                postdotEntityType: 'channel',
                postdotEntityId: channelId,
                limit: 30,
            })
        },
        collectAccount: async (reader, projectId, channelId) => {
            const collect = reader.collectBlueskyProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId)
        },
    },
    connectionFields: { handle: { label: m.provider_handle } },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Bluesky',
            account:
                connection.destination?.name ??
                connection.externalAccountName ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.bluesky,
        Media: BlueskyLinkMediaPreview,
        mediaClassName: 'rounded-lg',
    },
    comments: {
        countUnit: 'graphemes',
        inspectable: (externalId: string, _externalUrl: string | null) =>
            externalId.startsWith('at://'),
        textLimit: 300,
        maxLength: 3000,
        count: (text: string) =>
            [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length,
        linkAllowed: (url: string) => safeSameOrigin(url, 'https://bsky.app'),
    },
} as const satisfies ProviderDefinition
