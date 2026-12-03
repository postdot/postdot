import { withQuoteAuthoring, withThreadAuthoring } from '@postdot/core'
import type { ChannelProfileDefinition } from '@postdot/core'

import {
    MASTODON_DEFAULT_MAX_CHARACTERS,
    MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS,
    MASTODON_EXECUTION_CONTRACT_REVISION,
    MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION,
    MASTODON_VIDEO_EXECUTION_CONTRACT_REVISION,
    MASTODON_IMAGE_EXECUTION_CONTRACT_REVISION,
    MASTODON_MAX_VIDEO_BYTES,
    MASTODON_MAX_ALT_TEXT_LENGTH,
    MASTODON_MAX_LANGUAGE_LENGTH,
    MASTODON_MAX_SPOILER_TEXT_LENGTH,
    MASTODON_PROVIDER,
    mastodonVisibilityValues,
} from './contract'

export const mastodonImageChannelProfile: ChannelProfileDefinition = {
    id: MASTODON_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-mastodon-status-v1',
    schemaHash: 'sha256:postdot-mastodon-status-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                minLength: 1,
                maxLength: MASTODON_DEFAULT_MAX_CHARACTERS,
            },
            media: {
                type: 'array',
                maxItems: MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: {
                            type: 'string',
                            minLength: 1,
                            maxLength: MASTODON_MAX_ALT_TEXT_LENGTH,
                        },
                    },
                    required: ['assetId', 'accessibilityText'],
                    additionalProperties: false,
                },
            },
            visibility: { enum: [...mastodonVisibilityValues] },
            sensitive: { type: 'boolean' },
            spoilerText: {
                type: 'string',
                minLength: 1,
                maxLength: MASTODON_MAX_SPOILER_TEXT_LENGTH,
            },
            language: { type: 'string', minLength: 2, maxLength: MASTODON_MAX_LANGUAGE_LENGTH },
        },
        required: ['text', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    capabilities: {
        revision: 'mastodon-status-v1',
        textFields: [
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text'],
                maxLength: MASTODON_DEFAULT_MAX_CHARACTERS,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/jpeg', 'image/png'],
                maxItems: MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS,
                accessibilityTextRequired: true,
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: MASTODON_PROVIDER,
        revision: MASTODON_IMAGE_EXECUTION_CONTRACT_REVISION,
    },
}

export const mastodonVideoChannelProfile: ChannelProfileDefinition = {
    ...mastodonImageChannelProfile,
    version: 2,
    profileHash: 'sha256:postdot-mastodon-status-v2',
    schemaHash: 'sha256:postdot-mastodon-status-schema-v2',
    capabilities: {
        ...mastodonImageChannelProfile.capabilities,
        revision: 'mastodon-status-v2',
        mediaFields: mastodonImageChannelProfile.capabilities.mediaFields.map(field => ({
            ...field,
            families: ['image', 'video'],
            mimeTypes: [...field.mimeTypes, 'video/mp4'],
            allowMixedFamilies: false,
            familyConstraints: [
                {
                    family: 'video',
                    maxItems: 1,
                    maxBytesPerItem: MASTODON_MAX_VIDEO_BYTES,
                    duration: { minMilliseconds: 3000, maxMilliseconds: 1_800_000 },
                },
            ],
        })),
    },
    execution: {
        kind: 'built_in',
        contractId: MASTODON_PROVIDER,
        revision: MASTODON_VIDEO_EXECUTION_CONTRACT_REVISION,
    },
}

export const mastodonChannelProfile: ChannelProfileDefinition = {
    ...mastodonVideoChannelProfile,
    version: 3,
    profileHash: 'sha256:postdot-mastodon-status-v3',
    schemaHash: 'sha256:postdot-mastodon-status-schema-v3',
    contentSchema: {
        ...mastodonVideoChannelProfile.contentSchema,
        properties: {
            ...((mastodonVideoChannelProfile.contentSchema as Readonly<Record<string, unknown>>)
                .properties as Record<string, unknown>),
            poll: {
                type: 'object',
                properties: {
                    options: {
                        type: 'array',
                        minItems: 2,
                        maxItems: 4,
                        uniqueItems: true,
                        items: { type: 'string', minLength: 1, maxLength: 3000, pattern: '\\S' },
                    },
                    expiresIn: { type: 'integer', minimum: 300, maximum: 2629746 },
                    multiple: { type: 'boolean' },
                    hideTotals: { type: 'boolean' },
                },
                required: ['options', 'expiresIn'],
                additionalProperties: false,
            },
        },
    },
    capabilities: { ...mastodonVideoChannelProfile.capabilities, revision: 'mastodon-status-v3' },
    execution: {
        kind: 'built_in',
        contractId: MASTODON_PROVIDER,
        revision: MASTODON_EXECUTION_CONTRACT_REVISION,
    },
}

export function readMastodonTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}

export function readMastodonStatusOptions(content: Readonly<Record<string, unknown>>): {
    readonly visibility?: (typeof mastodonVisibilityValues)[number]
    readonly sensitive?: boolean
    readonly spoilerText?: string
    readonly language?: string
} {
    const visibility = content.visibility
    const sensitive = content.sensitive
    const spoilerText = content.spoilerText
    const language = content.language

    return {
        ...(typeof visibility === 'string' &&
        (mastodonVisibilityValues as readonly string[]).includes(visibility)
            ? { visibility: visibility as (typeof mastodonVisibilityValues)[number] }
            : {}),
        ...(typeof sensitive === 'boolean' ? { sensitive } : {}),
        ...(typeof spoilerText === 'string' && spoilerText.trim().length > 0
            ? { spoilerText: spoilerText.trim() }
            : {}),
        ...(typeof language === 'string' && language.trim().length > 0
            ? { language: language.trim() }
            : {}),
    }
}

export const mastodonThreadChannelProfile = withThreadAuthoring(
    mastodonChannelProfile,
    'status-v4',
    500
)

export const mastodonQuoteChannelProfile = withQuoteAuthoring(
    mastodonThreadChannelProfile,
    MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION,
    true
)
