import type { ChannelProfileDefinition, ChannelProfileValidationAdapter } from '@postdot/core'

import { tiktokPrivacyLevels } from './publisher'

export const tiktokExecutionRevision = 'video-photo-v1'

export const tiktokChannelProfile: ChannelProfileDefinition = {
    id: 'tiktok',
    version: 1,
    profileHash: 'sha256:postdot-tiktok-video-photo-v1',
    schemaHash: 'sha256:postdot-tiktok-video-photo-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            // Video captions (post_info.title) allow 2,200 characters; photo titles stay at 90, enforced at publish time.
            title: { type: 'string', maxLength: 2200 },
            description: { type: 'string', maxLength: 2200 },
            privacyLevel: { enum: [...tiktokPrivacyLevels], default: 'SELF_ONLY' },
            disableComment: { type: 'boolean' },
            disableDuet: { type: 'boolean' },
            disableStitch: { type: 'boolean' },
            brandContentToggle: { type: 'boolean' },
            brandOrganicToggle: { type: 'boolean' },
            isAigc: { type: 'boolean' },
            media: {
                type: 'array',
                minItems: 1,
                maxItems: 35,
                items: {
                    type: 'object',
                    properties: { assetId: { type: 'string', minLength: 1 } },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
        },
        required: ['media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'title', semantic: 'headline', path: '/title' },
        { id: 'description', semantic: 'primary_text', path: '/description' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId' },
        },
    ],
    capabilities: {
        revision: 'tiktok-video-photo-v1',
        textFields: [
            { bindingId: 'title', acceptedSourceFormats: ['plain_text'], maxLength: 2200 },
            { bindingId: 'description', acceptedSourceFormats: ['plain_text'], maxLength: 2200 },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['video', 'image'],
                mimeTypes: [
                    'video/mp4',
                    'video/quicktime',
                    'image/jpeg',
                    'image/png',
                    'image/webp',
                ],
                maxItems: 35,
                // Video ceiling; photos are additionally bounded to 100 MiB each (1 GiB per carousel) at publish time.
                maxBytesPerItem: 4_294_967_296,
                publicUrlRequired: false,
            },
        ],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'tiktok', revision: tiktokExecutionRevision },
}

export const tiktokChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: 'tiktok',
    prepareDuplicateContent(_profile, content) {
        return content
    },
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.revision !== tiktokExecutionRevision
        ) {
            return []
        }
        const issues: ReturnType<ChannelProfileValidationAdapter['validate']>[number][] = []
        if (content.brandContentToggle === true && content.brandOrganicToggle === true) {
            issues.push({
                path: '/brandOrganicToggle',
                severity: 'error',
                source: 'capability',
                code: 'tiktok.brand_toggles_conflict',
                message: 'Branded content and branded organic content cannot both be on for TikTok',
            })
        }
        return issues
    },
}
