import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import { isPinterestLinkUrl } from './auth'
import {
    PINTEREST_EXECUTION_CONTRACT_REVISION,
    PINTEREST_MAX_ALT_TEXT_LENGTH,
    PINTEREST_MAX_DESCRIPTION_LENGTH,
    PINTEREST_MAX_IMAGES,
    PINTEREST_MAX_LINK_LENGTH,
    PINTEREST_MAX_TITLE_LENGTH,
    PINTEREST_PROVIDER,
} from './contract'

export const pinterestChannelProfile: ChannelProfileDefinition = {
    id: PINTEREST_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-pinterest-post-v1',
    schemaHash: 'sha256:postdot-pinterest-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: PINTEREST_MAX_TITLE_LENGTH,
            },
            content: {
                type: 'string',
                minLength: 1,
                maxLength: PINTEREST_MAX_DESCRIPTION_LENGTH,
            },
            link: {
                type: 'string',
                minLength: 1,
                maxLength: PINTEREST_MAX_LINK_LENGTH,
                format: 'uri',
                title: 'Pin link',
                description: 'Optional web address a reader opens from the pin.',
            },
            alt_text: {
                type: 'string',
                minLength: 1,
                maxLength: PINTEREST_MAX_ALT_TEXT_LENGTH,
                title: 'Alt text',
                description: 'Optional text alternative for the pin image.',
            },
            media: {
                type: 'array',
                minItems: 1,
                maxItems: PINTEREST_MAX_IMAGES,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: {
                            type: 'string',
                            minLength: 1,
                            maxLength: PINTEREST_MAX_ALT_TEXT_LENGTH,
                        },
                    },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
        },
        required: ['title', 'media'],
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
                maxLength: PINTEREST_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: PINTEREST_MAX_DESCRIPTION_LENGTH,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
                minItems: 1,
                maxItems: PINTEREST_MAX_IMAGES,
                accessibilityTextRequired: false,
                publicUrlRequired: true,
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: PINTEREST_PROVIDER,
        revision: PINTEREST_EXECUTION_CONTRACT_REVISION,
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

export const pinterestChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: PINTEREST_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== PINTEREST_PROVIDER ||
            profile.execution.revision !== PINTEREST_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'pinterest.text_blank',
                    'Enter a non-blank Pinterest pin title'
                )
            )
        }
        if (typeof content.content === 'string' && content.content.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/content',
                    'pinterest.text_blank',
                    'Enter a non-blank Pinterest pin description or clear it'
                )
            )
        }
        if (typeof content.alt_text === 'string' && content.alt_text.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/alt_text',
                    'pinterest.text_blank',
                    'Enter non-blank Pinterest alt text or clear it'
                )
            )
        }
        if (typeof content.link === 'string') {
            if (content.link.trim().length === 0) {
                issues.push(
                    capabilityIssue(
                        '/link',
                        'pinterest.text_blank',
                        'Enter a non-blank Pinterest destination link or clear it'
                    )
                )
            } else if (!isPinterestLinkUrl(content.link)) {
                issues.push(
                    capabilityIssue(
                        '/link',
                        'pinterest.link_invalid',
                        'Enter an HTTPS destination link without embedded credentials'
                    )
                )
            }
        }

        return issues
    },
}

export function readPinterestTitleContent(
    content: Readonly<Record<string, unknown>>
): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readPinterestDescriptionContent(
    content: Readonly<Record<string, unknown>>
): string | null {
    const description = content.content
    return typeof description === 'string' && description.trim().length > 0 ? description : null
}

export type PinterestPostOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly link?: string
              readonly altText?: string
          }
      }
    | { readonly ok: false; readonly message: string }

export function readPinterestPostOptionalContent(
    content: Readonly<Record<string, unknown>>
): PinterestPostOptionalContentResult {
    let link: string | undefined
    if (content.link !== undefined) {
        if (typeof content.link !== 'string' || !isPinterestLinkUrl(content.link)) {
            return { ok: false, message: 'The Pinterest pin destination link is invalid' }
        }
        link = content.link
    }

    let altText: string | undefined
    if (content.alt_text !== undefined) {
        if (
            typeof content.alt_text !== 'string' ||
            content.alt_text.trim().length === 0 ||
            content.alt_text.length > PINTEREST_MAX_ALT_TEXT_LENGTH
        ) {
            return { ok: false, message: 'The Pinterest pin alt text is invalid' }
        }
        altText = content.alt_text
    }

    return {
        ok: true,
        options: {
            ...(link === undefined ? {} : { link }),
            ...(altText === undefined ? {} : { altText }),
        },
    }
}
