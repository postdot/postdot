import type { ChannelProfileDefinition, ChannelProfileValidationAdapter } from '@postdot/core'

import { youtubeUploadConsent } from './upload-consent'

export const youtubeExecutionRevision = 'video-v1'
const maxDescriptionBytes = 5000

export const youtubeChannelProfile: ChannelProfileDefinition = {
    id: 'youtube',
    version: 1,
    profileHash: 'sha256:postdot-youtube-video-v1',
    schemaHash: 'sha256:postdot-youtube-video-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[^<>]+$' },
            description: { type: 'string', maxLength: maxDescriptionBytes, pattern: '^[^<>]*$' },
            // Categories YouTube lets a channel assign in most regions; the API ID is stored.
            categoryId: {
                enum: [
                    '1',
                    '2',
                    '10',
                    '15',
                    '17',
                    '19',
                    '20',
                    '22',
                    '23',
                    '24',
                    '25',
                    '26',
                    '27',
                    '28',
                    '29',
                ],
                default: '22',
            },
            privacy: { enum: ['private', 'unlisted', 'public'], default: 'private' },
            madeForKids: { type: 'boolean' },
            containsSyntheticMedia: { type: 'boolean' },
            notifySubscribers: { type: 'boolean', default: false },
            agreeToYouTubeUploadTerms: { type: 'string', minLength: 1, maxLength: 32768 },
            media: {
                type: 'array',
                minItems: 1,
                maxItems: 1,
                items: {
                    type: 'object',
                    properties: { assetId: { type: 'string', minLength: 1 } },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
        },
        required: [
            'title',
            'madeForKids',
            'containsSyntheticMedia',
            'agreeToYouTubeUploadTerms',
            'media',
        ],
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
        revision: 'youtube-video-v1',
        textFields: [
            { bindingId: 'title', acceptedSourceFormats: ['plain_text'], maxLength: 100 },
            { bindingId: 'description', acceptedSourceFormats: ['plain_text'], maxLength: null },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['video'],
                mimeTypes: ['video/mp4'],
                maxItems: 1,
                maxBytesPerItem: 256_000_000_000,
                publicUrlRequired: false,
            },
        ],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'youtube', revision: youtubeExecutionRevision },
}

export const youtubeChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: 'youtube',
    prepareDuplicateContent(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.revision !== youtubeExecutionRevision
        ) {
            return content
        }
        const { agreeToYouTubeUploadTerms: _previousConsent, ...copy } = content
        return copy
    },
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.revision !== youtubeExecutionRevision
        ) {
            return []
        }
        const issues: ReturnType<ChannelProfileValidationAdapter['validate']>[number][] = []
        if (typeof content.title === 'string' && !content.title.trim()) {
            issues.push({
                path: '/title',
                severity: 'error',
                source: 'capability',
                code: 'youtube.title_blank',
                message: 'Enter a YouTube video title',
            })
        }
        if (
            typeof content.description === 'string' &&
            new TextEncoder().encode(content.description).length > maxDescriptionBytes
        ) {
            issues.push({
                path: '/description',
                severity: 'error',
                source: 'capability',
                code: 'youtube.description_too_large',
                message: 'The YouTube description must fit in 5,000 UTF-8 bytes',
            })
        }
        const consent = youtubeUploadConsent(content)
        if (!consent || content.agreeToYouTubeUploadTerms !== consent) {
            issues.push({
                path: '/agreeToYouTubeUploadTerms',
                severity: 'error',
                source: 'capability',
                code: 'youtube.upload_consent_required',
                message: 'Confirm the YouTube upload after choosing the video and its details',
            })
        }
        return issues
    },
}
