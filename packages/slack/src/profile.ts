import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    SLACK_EXECUTION_CONTRACT_REVISION,
    SLACK_MAX_TEXT_LENGTH,
    SLACK_PROVIDER,
} from './contract'

export const slackChannelProfile: ChannelProfileDefinition = {
    id: SLACK_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-slack-message-v1',
    schemaHash: 'sha256:postdot-slack-message-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                minLength: 1,
                maxLength: SLACK_MAX_TEXT_LENGTH,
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
            unfurlLinks: {
                type: 'boolean',
                title: 'Unfurl links',
                description: 'Let Slack expand links in the message into previews.',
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
                maxLength: SLACK_MAX_TEXT_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: SLACK_PROVIDER,
        revision: SLACK_EXECUTION_CONTRACT_REVISION,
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

export const slackChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: SLACK_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== SLACK_PROVIDER ||
            profile.execution.revision !== SLACK_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.text === 'string' && content.text.trim().length === 0) {
            issues.push(
                capabilityIssue('/text', 'slack.text_blank', 'Enter non-blank Slack message text')
            )
        }
        if (content.unfurlLinks !== undefined && typeof content.unfurlLinks !== 'boolean') {
            issues.push(
                capabilityIssue(
                    '/unfurlLinks',
                    'slack.unfurl_links_invalid',
                    'The Slack unfurl links option must be true or false'
                )
            )
        }

        return issues
    },
}

export function readSlackTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}

export type SlackMessageOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly unfurlLinks?: boolean
          }
      }
    | { readonly ok: false; readonly message: string }

export function readSlackMessageOptionalContent(
    content: Readonly<Record<string, unknown>>
): SlackMessageOptionalContentResult {
    let unfurlLinks: boolean | undefined
    if (content.unfurlLinks !== undefined) {
        if (typeof content.unfurlLinks !== 'boolean') {
            return { ok: false, message: 'The Slack unfurl links option must be a boolean' }
        }
        unfurlLinks = content.unfurlLinks
    }

    return {
        ok: true,
        options: unfurlLinks === undefined ? {} : { unfurlLinks },
    }
}
