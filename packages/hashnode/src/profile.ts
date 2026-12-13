import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    HASHNODE_EXECUTION_CONTRACT_REVISION,
    HASHNODE_MAX_BODY_LENGTH,
    HASHNODE_MAX_IMAGES,
    HASHNODE_MAX_ORIGINAL_URL_LENGTH,
    HASHNODE_MAX_SUBTITLE_LENGTH,
    HASHNODE_MAX_TAGS,
    HASHNODE_MAX_TAG_LENGTH,
    HASHNODE_MAX_TAG_SLUG_LENGTH,
    HASHNODE_MAX_TITLE_LENGTH,
    HASHNODE_PROVIDER,
} from './contract'
import { slugifyHashnodeTag } from './host'

export const hashnodeChannelProfile: ChannelProfileDefinition = {
    id: HASHNODE_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-hashnode-post-v1',
    schemaHash: 'sha256:postdot-hashnode-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: HASHNODE_MAX_TITLE_LENGTH,
            },
            content_markdown: {
                type: 'string',
                minLength: 1,
                maxLength: HASHNODE_MAX_BODY_LENGTH,
            },
            media: {
                type: 'array',
                maxItems: HASHNODE_MAX_IMAGES,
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
            subtitle: {
                type: 'string',
                title: 'Subtitle',
                description: 'Short subtitle shown under the post title on Hashnode.',
                minLength: 1,
                maxLength: HASHNODE_MAX_SUBTITLE_LENGTH,
            },
            tags: {
                type: 'array',
                title: 'Tags',
                description: 'Up to 5 tag names, each at most 50 characters.',
                maxItems: HASHNODE_MAX_TAGS,
                items: {
                    type: 'string',
                    minLength: 1,
                    maxLength: HASHNODE_MAX_TAG_LENGTH,
                },
            },
            original_article_url: {
                type: 'string',
                title: 'Original article URL',
                description:
                    'Original HTTP or HTTPS URL if this post was published elsewhere first.',
                minLength: 1,
                maxLength: HASHNODE_MAX_ORIGINAL_URL_LENGTH,
            },
        },
        required: ['title', 'content_markdown', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'title', semantic: 'headline', path: '/title' },
        { id: 'content_markdown', semantic: 'primary_text', path: '/content_markdown' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
        { id: 'tags', semantic: 'tags', path: '/tags' },
    ],
    capabilities: {
        revision: 'post-v1',
        textFields: [
            {
                bindingId: 'title',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: HASHNODE_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content_markdown',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: HASHNODE_MAX_BODY_LENGTH,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
                maxItems: HASHNODE_MAX_IMAGES,
                publicUrlRequired: true,
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: HASHNODE_PROVIDER,
        revision: HASHNODE_EXECUTION_CONTRACT_REVISION,
    },
}

export function isHashnodeTagValid(tag: string): boolean {
    const trimmed = tag.trim()
    if (trimmed.length === 0 || trimmed.length > HASHNODE_MAX_TAG_LENGTH) return false
    const slug = slugifyHashnodeTag(trimmed)
    return slug !== null && slug.length <= HASHNODE_MAX_TAG_SLUG_LENGTH
}

export function normalizeHashnodeHttpUrl(value: string): string | null {
    if (value.trim().length === 0 || value.length > HASHNODE_MAX_ORIGINAL_URL_LENGTH) return null
    try {
        const url = new URL(value)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username.length > 0 || url.password.length > 0) return null
        return url.toString()
    } catch {
        return null
    }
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

export const hashnodeChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: HASHNODE_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== HASHNODE_PROVIDER ||
            profile.execution.revision !== HASHNODE_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'hashnode.text_blank',
                    'Enter a non-blank Hashnode post title'
                )
            )
        }
        if (
            typeof content.content_markdown === 'string' &&
            content.content_markdown.trim().length === 0
        ) {
            issues.push(
                capabilityIssue(
                    '/content_markdown',
                    'hashnode.text_blank',
                    'Enter non-blank Hashnode Markdown content'
                )
            )
        }
        if (typeof content.subtitle === 'string' && content.subtitle.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/subtitle',
                    'hashnode.text_blank',
                    'Enter a non-blank subtitle or leave it unset'
                )
            )
        }
        if (
            typeof content.original_article_url === 'string' &&
            normalizeHashnodeHttpUrl(content.original_article_url) === null
        ) {
            issues.push(
                capabilityIssue(
                    '/original_article_url',
                    'hashnode.original_url_invalid',
                    'Enter an HTTP or HTTPS original article URL without embedded credentials'
                )
            )
        }
        if (Array.isArray(content.tags)) {
            const seen = new Set<string>()
            for (const [index, tag] of content.tags.entries()) {
                if (typeof tag !== 'string') continue
                if (!isHashnodeTagValid(tag)) {
                    issues.push(
                        capabilityIssue(
                            `/tags/${index}`,
                            'hashnode.tag_invalid',
                            'Hashnode tags must contain 1 to 50 characters'
                        )
                    )
                    continue
                }
                const normalized = tag.trim().toLowerCase()
                if (seen.has(normalized)) {
                    issues.push(
                        capabilityIssue(
                            `/tags/${index}`,
                            'hashnode.tags_duplicate',
                            'Hashnode tags must be unique'
                        )
                    )
                    continue
                }
                seen.add(normalized)
            }
        }

        return issues
    },
}

export function readHashnodeTitleContent(
    content: Readonly<Record<string, unknown>>
): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readHashnodeBodyContent(content: Readonly<Record<string, unknown>>): string | null {
    const body = content.content_markdown
    return typeof body === 'string' && body.trim().length > 0 ? body : null
}

export type HashnodePostOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly subtitle?: string
              readonly tags?: readonly string[]
              readonly originalArticleUrl?: string
          }
      }
    | { readonly ok: false; readonly message: string }

export function readHashnodePostOptionalContent(
    content: Readonly<Record<string, unknown>>
): HashnodePostOptionalContentResult {
    let subtitle: string | undefined
    if (content.subtitle !== undefined) {
        if (typeof content.subtitle !== 'string') {
            return { ok: false, message: 'The Hashnode subtitle must be a string' }
        }
        subtitle = content.subtitle
    }

    let tags: readonly string[] | undefined
    if (content.tags !== undefined) {
        if (!Array.isArray(content.tags) || content.tags.some(item => typeof item !== 'string')) {
            return { ok: false, message: 'The Hashnode tags list must contain strings only' }
        }
        tags = content.tags as string[]
    }

    let originalArticleUrl: string | undefined
    if (content.original_article_url !== undefined) {
        if (typeof content.original_article_url !== 'string') {
            return { ok: false, message: 'The Hashnode original article URL must be a string' }
        }
        originalArticleUrl = content.original_article_url
    }

    return {
        ok: true,
        options: {
            ...(subtitle === undefined ? {} : { subtitle }),
            ...(tags === undefined ? {} : { tags }),
            ...(originalArticleUrl === undefined ? {} : { originalArticleUrl }),
        },
    }
}
