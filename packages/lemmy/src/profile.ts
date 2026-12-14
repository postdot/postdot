import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    LEMMY_EXECUTION_CONTRACT_REVISION,
    LEMMY_MAX_BODY_LENGTH,
    LEMMY_MAX_TITLE_LENGTH,
    LEMMY_PROVIDER,
} from './contract'

export const lemmyChannelProfile: ChannelProfileDefinition = {
    id: LEMMY_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-lemmy-post-v1',
    schemaHash: 'sha256:postdot-lemmy-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: LEMMY_MAX_TITLE_LENGTH,
            },
            content: {
                type: 'string',
                minLength: 1,
                maxLength: LEMMY_MAX_BODY_LENGTH,
            },
            media: {
                type: 'array',
                maxItems: 0,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: { type: 'string', minLength: 1 },
                    },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
        },
        required: ['title', 'content', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'title', semantic: 'headline', path: '/title' },
        { id: 'content', semantic: 'primary_text', path: '/content' },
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
                bindingId: 'title',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: LEMMY_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: LEMMY_MAX_BODY_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: LEMMY_PROVIDER,
        revision: LEMMY_EXECUTION_CONTRACT_REVISION,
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

export const lemmyChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: LEMMY_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== LEMMY_PROVIDER ||
            profile.execution.revision !== LEMMY_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue('/title', 'lemmy.text_blank', 'Enter a non-blank Lemmy post title')
            )
        }
        if (typeof content.content === 'string' && content.content.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/content',
                    'lemmy.text_blank',
                    'Enter non-blank Lemmy post content'
                )
            )
        }

        return issues
    },
}

export function readLemmyTitleContent(content: Readonly<Record<string, unknown>>): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readLemmyBodyContent(content: Readonly<Record<string, unknown>>): string | null {
    const body = content.content
    return typeof body === 'string' && body.trim().length > 0 ? body : null
}
