import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    NOSTR_EXECUTION_CONTRACT_REVISION,
    NOSTR_MAX_NOTE_LENGTH,
    NOSTR_PROVIDER,
} from './contract'

export const nostrChannelProfile: ChannelProfileDefinition = {
    id: NOSTR_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-nostr-note-v1',
    schemaHash: 'sha256:postdot-nostr-note-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                minLength: 1,
                maxLength: NOSTR_MAX_NOTE_LENGTH,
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
        revision: 'note-v1',
        textFields: [
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text'],
                maxLength: NOSTR_MAX_NOTE_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: NOSTR_PROVIDER,
        revision: NOSTR_EXECUTION_CONTRACT_REVISION,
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

export const nostrChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: NOSTR_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== NOSTR_PROVIDER ||
            profile.execution.revision !== NOSTR_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.text === 'string' && content.text.trim().length === 0) {
            issues.push(
                capabilityIssue('/text', 'nostr.text_blank', 'Enter non-blank Nostr note text')
            )
        }
        if (content.media !== undefined && !Array.isArray(content.media)) {
            issues.push(
                capabilityIssue(
                    '/media',
                    'nostr.media_unsupported',
                    'Nostr text notes do not carry media through Postdot'
                )
            )
        }
        if (Array.isArray(content.media) && content.media.length > 0) {
            issues.push(
                capabilityIssue(
                    '/media',
                    'nostr.media_unsupported',
                    'Nostr text notes do not carry media through Postdot'
                )
            )
        }

        return issues
    },
}

export function readNostrTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}
