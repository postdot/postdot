import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    PIXELFED_EXECUTION_CONTRACT_REVISION,
    PIXELFED_MAX_ALT_TEXT_LENGTH,
    PIXELFED_MAX_IMAGE_BYTES,
    PIXELFED_MAX_MEDIA_ITEMS,
    PIXELFED_MAX_SPOILER_TEXT_LENGTH,
    PIXELFED_MAX_TEXT_LENGTH,
    PIXELFED_MAX_VIDEO_BYTES,
    PIXELFED_PROVIDER,
    pixelfedVisibilities,
    type PixelfedVisibility,
} from './contract'

export const pixelfedChannelProfile: ChannelProfileDefinition = {
    id: PIXELFED_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-pixelfed-photo-v1',
    schemaHash: 'sha256:postdot-pixelfed-photo-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                title: 'Caption',
                description: 'Caption shown under the photos on your Pixelfed installation.',
                minLength: 1,
                maxLength: PIXELFED_MAX_TEXT_LENGTH,
            },
            media: {
                type: 'array',
                title: 'Photos or video',
                description: 'Pixelfed posts need at least one photo or video.',
                minItems: 1,
                maxItems: PIXELFED_MAX_MEDIA_ITEMS,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: {
                            type: 'string',
                            minLength: 1,
                            maxLength: PIXELFED_MAX_ALT_TEXT_LENGTH,
                        },
                    },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
            visibility: {
                title: 'Visibility',
                description: 'Who can see this post on the Pixelfed installation.',
                enum: [...pixelfedVisibilities],
            },
            sensitive: {
                type: 'boolean',
                title: 'Mark media sensitive',
                description:
                    'Hide the photos or video behind a warning until a reader reveals them.',
            },
            spoilerText: {
                type: 'string',
                title: 'Content warning',
                description:
                    'Short warning shown instead of the caption until a reader expands it.',
                minLength: 1,
                maxLength: PIXELFED_MAX_SPOILER_TEXT_LENGTH,
            },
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
        revision: 'photo-v1',
        textFields: [
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text'],
                minLength: 1,
                maxLength: PIXELFED_MAX_TEXT_LENGTH,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image', 'video'],
                mimeTypes: [
                    'image/jpeg',
                    'image/png',
                    'image/webp',
                    'video/mp4',
                    'video/quicktime',
                ],
                minItems: 1,
                maxItems: PIXELFED_MAX_MEDIA_ITEMS,
                maxBytesPerItem: PIXELFED_MAX_IMAGE_BYTES,
                allowMixedFamilies: false,
                accessibilityTextRequired: false,
                familyConstraints: [
                    {
                        family: 'video',
                        maxItems: 1,
                        maxBytesPerItem: PIXELFED_MAX_VIDEO_BYTES,
                        duration: { minMilliseconds: 1_000, maxMilliseconds: 900_000 },
                    },
                ],
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: PIXELFED_PROVIDER,
        revision: PIXELFED_EXECUTION_CONTRACT_REVISION,
    },
}

export function isPixelfedVisibility(value: unknown): value is PixelfedVisibility {
    return typeof value === 'string' && (pixelfedVisibilities as readonly string[]).includes(value)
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

function readMediaItems(
    content: Readonly<Record<string, unknown>>
): readonly Readonly<Record<string, unknown>>[] {
    const media = content.media
    if (!Array.isArray(media)) return []
    return media.filter(
        (item): item is Readonly<Record<string, unknown>> =>
            typeof item === 'object' && item !== null && !Array.isArray(item)
    )
}

export const pixelfedChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: PIXELFED_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== PIXELFED_PROVIDER ||
            profile.execution.revision !== PIXELFED_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.text === 'string' && content.text.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/text',
                    'pixelfed.text_blank',
                    'Enter a non-blank Pixelfed caption'
                )
            )
        }
        for (const [index, item] of readMediaItems(content).entries()) {
            const accessibilityText = item.accessibilityText
            if (typeof accessibilityText === 'string' && accessibilityText.trim().length === 0) {
                issues.push(
                    capabilityIssue(
                        `/media/${index}/accessibilityText`,
                        'pixelfed.accessibility_text_blank',
                        'Enter non-blank alternative text or leave it unset'
                    )
                )
            }
            if (
                typeof accessibilityText === 'string' &&
                accessibilityText.length > PIXELFED_MAX_ALT_TEXT_LENGTH
            ) {
                issues.push(
                    capabilityIssue(
                        `/media/${index}/accessibilityText`,
                        'pixelfed.accessibility_text_too_long',
                        'The alternative text is too long'
                    )
                )
            }
        }

        if (content.visibility !== undefined && !isPixelfedVisibility(content.visibility)) {
            issues.push(
                capabilityIssue(
                    '/visibility',
                    'pixelfed.visibility_invalid',
                    'Choose public, unlisted or private for the Pixelfed post visibility'
                )
            )
        }
        if (content.sensitive !== undefined && typeof content.sensitive !== 'boolean') {
            issues.push(
                capabilityIssue(
                    '/sensitive',
                    'pixelfed.sensitive_invalid',
                    'The Pixelfed sensitive option must be true or false'
                )
            )
        }
        if (content.spoilerText !== undefined) {
            const spoilerText = content.spoilerText
            if (
                typeof spoilerText !== 'string' ||
                spoilerText.trim().length === 0 ||
                spoilerText.trim().length > PIXELFED_MAX_SPOILER_TEXT_LENGTH
            ) {
                issues.push(
                    capabilityIssue(
                        '/spoilerText',
                        'pixelfed.spoiler_text_invalid',
                        `Enter a content warning of up to ${PIXELFED_MAX_SPOILER_TEXT_LENGTH} characters, or leave it unset`
                    )
                )
            }
        }

        return issues
    },
}

export function readPixelfedTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}

export type PixelfedStatusOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly visibility?: PixelfedVisibility
              readonly sensitive?: boolean
              readonly spoilerText?: string
          }
      }
    | { readonly ok: false; readonly message: string }

export function readPixelfedStatusOptionalContent(
    content: Readonly<Record<string, unknown>>
): PixelfedStatusOptionalContentResult {
    let visibility: PixelfedVisibility | undefined
    if (content.visibility !== undefined) {
        if (!isPixelfedVisibility(content.visibility)) {
            return { ok: false, message: 'The Pixelfed post visibility is invalid' }
        }
        visibility = content.visibility
    }

    let sensitive: boolean | undefined
    if (content.sensitive !== undefined) {
        if (typeof content.sensitive !== 'boolean') {
            return { ok: false, message: 'The Pixelfed sensitive option must be a boolean' }
        }
        sensitive = content.sensitive
    }

    let spoilerText: string | undefined
    if (content.spoilerText !== undefined) {
        if (typeof content.spoilerText !== 'string') {
            return { ok: false, message: 'The Pixelfed content warning must be a string' }
        }
        const trimmed = content.spoilerText.trim()
        if (trimmed.length === 0 || trimmed.length > PIXELFED_MAX_SPOILER_TEXT_LENGTH) {
            return { ok: false, message: 'The Pixelfed content warning is invalid' }
        }
        spoilerText = trimmed
    }

    return {
        ok: true,
        options: {
            ...(visibility === undefined ? {} : { visibility }),
            ...(sensitive === undefined ? {} : { sensitive }),
            ...(spoilerText === undefined ? {} : { spoilerText }),
        },
    }
}
