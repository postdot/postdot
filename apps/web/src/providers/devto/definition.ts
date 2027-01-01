import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { ArticleStatus, ArticleTags } from './preview-metadata'

export const devtoProvider = {
    id: 'devto',
    supportsRemoteRemoval: true,
    supportsRemoteEdit: true,
    projectRemoteEdit: (content, edit) => ({
        ...content,
        ...(edit.title === undefined ? {} : { title: edit.title }),
        ...(edit.tags === undefined ? {} : { tags: edit.tags }),
        ...(edit.canonicalUrl === undefined
            ? {}
            : { canonical_url: edit.canonicalUrl ?? undefined }),
        ...(edit.series === undefined ? {} : { series: edit.series ?? undefined }),
    }),
    unpublishesOnRemoteRemoval: true,
    templateUpgrade: { revision: 'article-v1', presetId: 'devto' },
    validationMessages: {
        'devto.canonical_url_invalid': () => m.editor_field_devto_canonical_url(),
        'devto.tag_invalid': () => m.editor_field_devto_tag(),
        'devto.tags_duplicate': () => m.editor_field_devto_tags_duplicate(),
        'devto.text_blank': () => m.editor_field_devto_text_blank(),
    },
    fieldLabels: {
        '/tags': locale => m.devto_field_tags({}, { locale }),
        '/description': locale => m.devto_field_description({}, { locale }),
        '/series': locale => m.devto_field_series({}, { locale }),
        '/canonical_url': locale => m.devto_field_canonical_url({}, { locale }),
        '/ai_disclosure_level': locale => m.devto_field_ai_disclosure({}, { locale }),
        '/published': locale => m.devto_field_published({}, { locale }),
        '/organization_id': locale => m.devto_field_organization({}, { locale }),
    },
    optionLabels: {
        '/ai_disclosure_level': {
            not_disclosed: locale => m.devto_ai_not_disclosed({}, { locale }),
            no_ai: locale => m.devto_ai_no_ai({}, { locale }),
            some_ai: locale => m.devto_ai_some_ai({}, { locale }),
            fully_autonomous: locale => m.devto_ai_fully_autonomous({}, { locale }),
        },
    },
    name: 'DEV.to',
    suggestedName: 'DEV.to',
    profileLabel: () => m.channel_devto_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    analytics: {
        assistantHistory: true,
        listHistory: async (reader, projectId, publicationId, metricName, cursor, range) => {
            const read = reader.listDevtoProviderAnalytics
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
            { key: 'page_views', label: () => m.performance_views() },
            { key: 'reactions', label: () => m.performance_reactions() },
            { key: 'comments', label: () => m.performance_comments() },
        ],
        listLatest: async (reader, projectId, ids) => {
            const read = reader.listLatestDevtoProviderAnalytics
            if (!read) throw new Error('Provider analytics reader is unavailable')
            return read(projectId, ids)
        },
        collect: async (reader, projectId, channelId, publicationId) => {
            const collect = reader.collectDevtoProviderAnalytics
            if (!collect) throw new Error('Provider analytics collector is unavailable')
            return collect(projectId, channelId, publicationId)
        },
    },
    connectionFields: {
        apiKey: { label: m.provider_devto_api_key, help: m.provider_devto_api_key_help },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'DEV.to',
            account:
                connection.destination?.name ??
                connection.externalAccountName ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.devto,
        BeforeTitle: ArticleStatus,
        AfterTitle: ArticleTags,
    },
    comments: {
        readOnly: true,
        textLimit: 0,
        maxLength: 0,
        countUnit: 'utf16',
        count: text => text.length,
        inspectable: externalId => /^[1-9]\d*$/.test(externalId),
        linkAllowed: url => {
            try {
                const parsed = new URL(url)
                return parsed.protocol === 'https:' && parsed.hostname === 'dev.to'
            } catch {
                return false
            }
        },
    },
} as const satisfies ProviderDefinition
