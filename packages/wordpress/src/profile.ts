import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    WORDPRESS_EXECUTION_CONTRACT_REVISION,
    WORDPRESS_MAX_BODY_LENGTH,
    WORDPRESS_MAX_EXCERPT_LENGTH,
    WORDPRESS_MAX_SLUG_LENGTH,
    WORDPRESS_MAX_TITLE_LENGTH,
    WORDPRESS_PROVIDER,
    wordpressPostStatuses,
    type WordPressPostStatus,
} from './contract'

const WORDPRESS_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isWordPressSlugValid(slug: string): boolean {
    const trimmed = slug.trim()
    return (
        trimmed.length > 0 &&
        trimmed.length <= WORDPRESS_MAX_SLUG_LENGTH &&
        WORDPRESS_SLUG_PATTERN.test(trimmed)
    )
}

export const wordpressChannelProfile: ChannelProfileDefinition = {
    id: WORDPRESS_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-wordpress-post-v1',
    schemaHash: 'sha256:postdot-wordpress-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: WORDPRESS_MAX_TITLE_LENGTH,
            },
            content: {
                type: 'string',
                minLength: 1,
                maxLength: WORDPRESS_MAX_BODY_LENGTH,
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
            excerpt: {
                type: 'string',
                title: 'Excerpt',
                description: 'Short summary shown in WordPress post listings and previews.',
                minLength: 1,
                maxLength: WORDPRESS_MAX_EXCERPT_LENGTH,
            },
            status: {
                title: 'Publish immediately',
                description: 'Set to draft to save the post as a draft in WordPress.',
                enum: [...wordpressPostStatuses],
            },
            slug: {
                type: 'string',
                title: 'Slug',
                description:
                    'URL segment of the post, using lowercase letters, numbers and hyphens.',
                minLength: 1,
                maxLength: WORDPRESS_MAX_SLUG_LENGTH,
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
                maxLength: WORDPRESS_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: WORDPRESS_MAX_BODY_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: WORDPRESS_PROVIDER,
        revision: WORDPRESS_EXECUTION_CONTRACT_REVISION,
    },
}

export function isWordPressPostStatus(value: unknown): value is WordPressPostStatus {
    return typeof value === 'string' && (wordpressPostStatuses as readonly string[]).includes(value)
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

export const wordpressChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: WORDPRESS_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== WORDPRESS_PROVIDER ||
            profile.execution.revision !== WORDPRESS_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'wordpress.text_blank',
                    'Enter a non-blank WordPress post title'
                )
            )
        }
        if (typeof content.content === 'string' && content.content.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/content',
                    'wordpress.text_blank',
                    'Enter non-blank WordPress post content'
                )
            )
        }
        if (typeof content.excerpt === 'string' && content.excerpt.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/excerpt',
                    'wordpress.text_blank',
                    'Enter a non-blank excerpt or leave it unset'
                )
            )
        }
        if (content.status !== undefined && !isWordPressPostStatus(content.status)) {
            issues.push(
                capabilityIssue(
                    '/status',
                    'wordpress.status_invalid',
                    'Choose draft or publish for the WordPress post'
                )
            )
        }
        if (typeof content.slug === 'string' && !isWordPressSlugValid(content.slug)) {
            issues.push(
                capabilityIssue(
                    '/slug',
                    'wordpress.slug_invalid',
                    'Use lowercase letters, numbers and hyphens for the WordPress slug'
                )
            )
        }

        return issues
    },
}

export function readWordPressTitleContent(
    content: Readonly<Record<string, unknown>>
): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readWordPressBodyContent(
    content: Readonly<Record<string, unknown>>
): string | null {
    const body = content.content
    return typeof body === 'string' && body.trim().length > 0 ? body : null
}

export type WordPressPostOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly status?: WordPressPostStatus
              readonly excerpt?: string
              readonly slug?: string
          }
      }
    | { readonly ok: false; readonly message: string }

export function readWordPressPostOptionalContent(
    content: Readonly<Record<string, unknown>>
): WordPressPostOptionalContentResult {
    let status: WordPressPostStatus | undefined
    if (content.status !== undefined) {
        if (!isWordPressPostStatus(content.status)) {
            return { ok: false, message: 'The WordPress post status is invalid' }
        }
        status = content.status
    }

    let excerpt: string | undefined
    if (content.excerpt !== undefined) {
        if (typeof content.excerpt !== 'string') {
            return { ok: false, message: 'The WordPress excerpt must be a string' }
        }
        excerpt = content.excerpt
    }

    let slug: string | undefined
    if (content.slug !== undefined) {
        if (typeof content.slug !== 'string' || !isWordPressSlugValid(content.slug)) {
            return { ok: false, message: 'The WordPress slug is invalid' }
        }
        slug = content.slug
    }

    return {
        ok: true,
        options: {
            ...(status === undefined ? {} : { status }),
            ...(excerpt === undefined ? {} : { excerpt }),
            ...(slug === undefined ? {} : { slug }),
        },
    }
}
