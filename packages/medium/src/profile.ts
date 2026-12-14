import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import { isMediumCanonicalUrl, normalizeMediumCanonicalUrl } from './auth'
import {
    MEDIUM_EXECUTION_CONTRACT_REVISION,
    MEDIUM_MAX_CANONICAL_URL_LENGTH,
    MEDIUM_MAX_CONTENT_LENGTH,
    MEDIUM_MAX_TAG_LENGTH,
    MEDIUM_MAX_TAGS,
    MEDIUM_MAX_TITLE_LENGTH,
    MEDIUM_PROVIDER,
    mediumPublishStatuses,
    type MediumPublishStatus,
} from './contract'

export const mediumChannelProfile: ChannelProfileDefinition = {
    id: MEDIUM_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-medium-post-v1',
    schemaHash: 'sha256:postdot-medium-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: MEDIUM_MAX_TITLE_LENGTH,
            },
            content_markdown: {
                type: 'string',
                minLength: 1,
                maxLength: MEDIUM_MAX_CONTENT_LENGTH,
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
            tags: {
                type: 'array',
                title: 'Tags',
                description: 'Up to 5 tags, each at most 50 characters.',
                maxItems: MEDIUM_MAX_TAGS,
                items: {
                    type: 'string',
                    minLength: 1,
                    maxLength: MEDIUM_MAX_TAG_LENGTH,
                },
            },
            canonical_url: {
                type: 'string',
                title: 'Canonical URL',
                description:
                    'Original HTTP or HTTPS URL if this post was published elsewhere first.',
                minLength: 1,
                maxLength: MEDIUM_MAX_CANONICAL_URL_LENGTH,
            },
            publish_status: {
                type: 'string',
                title: 'Publish status',
                description:
                    'Whether Medium publishes the post, keeps it as a draft, or leaves it unlisted.',
                enum: [...mediumPublishStatuses],
            },
            notify_followers: {
                type: 'boolean',
                title: 'Notify followers',
                description: 'Tell followers about the post when it is published.',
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
                maxLength: MEDIUM_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content_markdown',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: MEDIUM_MAX_CONTENT_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: MEDIUM_PROVIDER,
        revision: MEDIUM_EXECUTION_CONTRACT_REVISION,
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

export function isMediumTagValid(tag: string): boolean {
    const trimmed = tag.trim()
    return trimmed.length > 0 && trimmed.length <= MEDIUM_MAX_TAG_LENGTH
}

export function isMediumPublishStatus(value: unknown): value is MediumPublishStatus {
    return typeof value === 'string' && (mediumPublishStatuses as readonly string[]).includes(value)
}

export const mediumChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: MEDIUM_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== MEDIUM_PROVIDER ||
            profile.execution.revision !== MEDIUM_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'medium.text_blank',
                    'Enter a non-blank Medium post title'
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
                    'medium.text_blank',
                    'Enter non-blank Medium Markdown content'
                )
            )
        }
        if (content.canonical_url !== undefined) {
            if (
                typeof content.canonical_url !== 'string' ||
                content.canonical_url.trim().length === 0 ||
                !isMediumCanonicalUrl(content.canonical_url)
            ) {
                issues.push(
                    capabilityIssue(
                        '/canonical_url',
                        'medium.canonical_url_invalid',
                        'Enter a public HTTP or HTTPS canonical URL without embedded credentials, or leave it unset'
                    )
                )
            }
        }
        if (
            content.publish_status !== undefined &&
            !isMediumPublishStatus(content.publish_status)
        ) {
            issues.push(
                capabilityIssue(
                    '/publish_status',
                    'medium.publish_status_invalid',
                    'Choose public, draft, or unlisted for the Medium publish status'
                )
            )
        }
        if (
            content.notify_followers !== undefined &&
            typeof content.notify_followers !== 'boolean'
        ) {
            issues.push(
                capabilityIssue(
                    '/notify_followers',
                    'medium.notify_followers_invalid',
                    'The Medium notify followers option must be true or false'
                )
            )
        }
        if (Array.isArray(content.tags)) {
            const seen = new Set<string>()
            for (const [index, tag] of content.tags.entries()) {
                if (typeof tag !== 'string') continue
                if (!isMediumTagValid(tag)) {
                    issues.push(
                        capabilityIssue(
                            `/tags/${index}`,
                            'medium.tag_invalid',
                            'Medium tags must contain 1 to 50 characters'
                        )
                    )
                    continue
                }
                const normalized = tag.trim().toLowerCase()
                if (seen.has(normalized)) {
                    issues.push(
                        capabilityIssue(
                            `/tags/${index}`,
                            'medium.tags_duplicate',
                            'Medium tags must be unique'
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

export function readMediumTitleContent(content: Readonly<Record<string, unknown>>): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readMediumBodyContent(content: Readonly<Record<string, unknown>>): string | null {
    const body = content.content_markdown
    return typeof body === 'string' && body.trim().length > 0 ? body : null
}

export type MediumPostOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly tags?: readonly string[]
              readonly canonicalUrl?: string
              readonly publishStatus?: MediumPublishStatus
              readonly notifyFollowers?: boolean
          }
      }
    | { readonly ok: false; readonly message: string }

export function readMediumPostOptionalContent(
    content: Readonly<Record<string, unknown>>
): MediumPostOptionalContentResult {
    let tags: readonly string[] | undefined
    if (content.tags !== undefined) {
        if (!Array.isArray(content.tags) || content.tags.some(item => typeof item !== 'string')) {
            return { ok: false, message: 'The Medium tags list must contain strings only' }
        }
        tags = content.tags as string[]
    }

    let canonicalUrl: string | undefined
    if (content.canonical_url !== undefined) {
        if (typeof content.canonical_url !== 'string') {
            return { ok: false, message: 'The Medium canonical URL must be a string' }
        }
        try {
            canonicalUrl = normalizeMediumCanonicalUrl(content.canonical_url)
        } catch {
            return {
                ok: false,
                message: 'Enter a public HTTP or HTTPS canonical URL or leave it unset',
            }
        }
    }

    let publishStatus: MediumPublishStatus | undefined
    if (content.publish_status !== undefined) {
        if (!isMediumPublishStatus(content.publish_status)) {
            return {
                ok: false,
                message: 'The Medium publish status must be public, draft, or unlisted',
            }
        }
        publishStatus = content.publish_status
    }

    let notifyFollowers: boolean | undefined
    if (content.notify_followers !== undefined) {
        if (typeof content.notify_followers !== 'boolean') {
            return { ok: false, message: 'The Medium notify followers option must be a boolean' }
        }
        notifyFollowers = content.notify_followers
    }

    return {
        ok: true,
        options: {
            ...(tags === undefined ? {} : { tags }),
            ...(canonicalUrl === undefined ? {} : { canonicalUrl }),
            ...(publishStatus === undefined ? {} : { publishStatus }),
            ...(notifyFollowers === undefined ? {} : { notifyFollowers }),
        },
    }
}
