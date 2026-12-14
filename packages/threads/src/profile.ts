import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    THREADS_EXECUTION_CONTRACT_REVISION,
    THREADS_MAX_ALT_TEXT_LENGTH,
    THREADS_MAX_MEDIA_ITEMS,
    THREADS_MAX_TEXT_LENGTH,
    THREADS_MAX_VIDEO_BYTES,
    THREADS_PROVIDER,
} from './contract'

export const threadsChannelProfile: ChannelProfileDefinition = {
    id: THREADS_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-threads-post-v1',
    schemaHash: 'sha256:postdot-threads-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                minLength: 1,
                maxLength: THREADS_MAX_TEXT_LENGTH,
            },
            media: {
                type: 'array',
                maxItems: THREADS_MAX_MEDIA_ITEMS,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: {
                            type: 'string',
                            minLength: 1,
                            maxLength: THREADS_MAX_ALT_TEXT_LENGTH,
                        },
                    },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
        },
        required: ['media'],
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
        revision: 'post-v1',
        textFields: [
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text'],
                maxLength: THREADS_MAX_TEXT_LENGTH,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image', 'video'],
                mimeTypes: ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'],
                maxItems: THREADS_MAX_MEDIA_ITEMS,
                maxBytesPerItem: THREADS_MAX_VIDEO_BYTES,
                accessibilityTextRequired: false,
                allowMixedFamilies: true,
                // Threads fetches the media itself, so it must be reachable.
                publicUrlRequired: true,
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: THREADS_PROVIDER,
        revision: THREADS_EXECUTION_CONTRACT_REVISION,
    },
}

function capabilityIssue(path: string, code: string, message: string): ValidationIssue {
    return {
        path,
        severity: 'error',
        source: 'capability',
        code,
        message,
    }
}

export const threadsChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: THREADS_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== THREADS_PROVIDER ||
            profile.execution.revision !== THREADS_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        const text = content.text
        const hasText = typeof text === 'string' && text.trim().length > 0
        if (typeof text === 'string' && text.trim().length === 0) {
            issues.push(
                capabilityIssue('/text', 'threads.text_blank', 'Enter non-blank Threads post text')
            )
        }
        const media = content.media
        const hasMedia = Array.isArray(media) && media.length > 0
        if (!hasText && !hasMedia) {
            issues.push(
                capabilityIssue(
                    '/media',
                    'threads.content_required',
                    'Add Threads post text or media'
                )
            )
        }
        if (Array.isArray(media)) {
            for (const [index, item] of media.entries()) {
                if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
                const accessibilityText = (item as { accessibilityText?: unknown })
                    .accessibilityText
                if (
                    typeof accessibilityText === 'string' &&
                    accessibilityText.trim().length === 0
                ) {
                    issues.push(
                        capabilityIssue(
                            `/media/${index}/accessibilityText`,
                            'threads.accessibility_text_blank',
                            'Describe the media instead of leaving the accessibility text blank'
                        )
                    )
                }
            }
        }

        return issues
    },
}

export function readThreadsTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}

export function readThreadsMediaAssetIds(
    content: Readonly<Record<string, unknown>>
): readonly string[] | null {
    const media = content.media
    if (!Array.isArray(media) || media.length > THREADS_MAX_MEDIA_ITEMS) return null
    const assetIds: string[] = []
    for (const item of media) {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
        const assetId = (item as { assetId?: unknown }).assetId
        if (typeof assetId !== 'string' || assetId.trim().length === 0) return null
        assetIds.push(assetId.trim())
    }
    return assetIds
}
