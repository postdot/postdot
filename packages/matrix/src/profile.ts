import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    MATRIX_EXECUTION_CONTRACT_REVISION,
    MATRIX_MAX_TEXT_LENGTH,
    MATRIX_PROVIDER,
} from './contract'

export const matrixChannelProfile: ChannelProfileDefinition = {
    id: MATRIX_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-matrix-message-v1',
    schemaHash: 'sha256:postdot-matrix-message-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                minLength: 1,
                maxLength: MATRIX_MAX_TEXT_LENGTH,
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
        revision: 'message-v1',
        textFields: [
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text'],
                maxLength: MATRIX_MAX_TEXT_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: MATRIX_PROVIDER,
        revision: MATRIX_EXECUTION_CONTRACT_REVISION,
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

export const matrixChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: MATRIX_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== MATRIX_PROVIDER ||
            profile.execution.revision !== MATRIX_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.text === 'string' && content.text.trim().length === 0) {
            issues.push(
                capabilityIssue('/text', 'matrix.text_blank', 'Enter non-blank Matrix message text')
            )
        }

        return issues
    },
}

export function readMatrixTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}
