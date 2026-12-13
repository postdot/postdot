import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    MICROPUB_EXECUTION_CONTRACT_REVISION,
    MICROPUB_MAX_BODY_LENGTH,
    MICROPUB_MAX_TITLE_LENGTH,
    MICROPUB_PROVIDER,
} from './contract'

export const micropubChannelProfile: ChannelProfileDefinition = {
    id: MICROPUB_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-micropub-post-v1',
    schemaHash: 'sha256:postdot-micropub-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                maxLength: MICROPUB_MAX_TITLE_LENGTH,
            },
            content: {
                type: 'string',
                minLength: 1,
                maxLength: MICROPUB_MAX_BODY_LENGTH,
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
        required: ['content', 'media'],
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
                maxLength: MICROPUB_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: MICROPUB_MAX_BODY_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: MICROPUB_PROVIDER,
        revision: MICROPUB_EXECUTION_CONTRACT_REVISION,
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

export const micropubChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: MICROPUB_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== MICROPUB_PROVIDER ||
            profile.execution.revision !== MICROPUB_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.content === 'string' && content.content.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/content',
                    'micropub.text_blank',
                    'Enter non-blank Micropub post content'
                )
            )
        }

        return issues
    },
}

export function readMicropubTitleContent(
    content: Readonly<Record<string, unknown>>
): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readMicropubBodyContent(content: Readonly<Record<string, unknown>>): string | null {
    const body = content.content
    return typeof body === 'string' && body.trim().length > 0 ? body : null
}
