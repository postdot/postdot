import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    GHOST_EXECUTION_CONTRACT_REVISION,
    GHOST_MAX_BODY_LENGTH,
    GHOST_MAX_EXCERPT_LENGTH,
    GHOST_MAX_IMAGES,
    GHOST_MAX_TAGS,
    GHOST_MAX_TAG_LENGTH,
    GHOST_MAX_TITLE_LENGTH,
    GHOST_PROVIDER,
    ghostPostStatuses,
    type GhostPostStatus,
} from './contract'

export const ghostChannelProfile: ChannelProfileDefinition = {
    id: GHOST_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-ghost-post-v1',
    schemaHash: 'sha256:postdot-ghost-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: GHOST_MAX_TITLE_LENGTH,
            },
            html: {
                type: 'string',
                minLength: 1,
                maxLength: GHOST_MAX_BODY_LENGTH,
            },
            media: {
                type: 'array',
                maxItems: GHOST_MAX_IMAGES,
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
                description: 'Up to 25 tag names, each at most 191 characters.',
                maxItems: GHOST_MAX_TAGS,
                items: {
                    type: 'string',
                    minLength: 1,
                    maxLength: GHOST_MAX_TAG_LENGTH,
                },
            },
            custom_excerpt: {
                type: 'string',
                title: 'Excerpt',
                description: 'Short summary shown in Ghost post listings and previews.',
                minLength: 1,
                maxLength: GHOST_MAX_EXCERPT_LENGTH,
            },
            status: {
                title: 'Publish immediately',
                description: 'Set to draft to save the post as a draft on Ghost.',
                enum: [...ghostPostStatuses],
            },
        },
        required: ['title', 'html', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'title', semantic: 'headline', path: '/title' },
        { id: 'html', semantic: 'primary_text', path: '/html' },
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
                maxLength: GHOST_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'html',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: GHOST_MAX_BODY_LENGTH,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
                maxItems: GHOST_MAX_IMAGES,
                publicUrlRequired: true,
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: GHOST_PROVIDER,
        revision: GHOST_EXECUTION_CONTRACT_REVISION,
    },
}

export function isGhostTagValid(tag: string): boolean {
    const trimmed = tag.trim()
    return trimmed.length > 0 && trimmed.length <= GHOST_MAX_TAG_LENGTH
}

export function isGhostPostStatus(value: unknown): value is GhostPostStatus {
    return typeof value === 'string' && (ghostPostStatuses as readonly string[]).includes(value)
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

export const ghostChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: GHOST_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== GHOST_PROVIDER ||
            profile.execution.revision !== GHOST_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue('/title', 'ghost.text_blank', 'Enter a non-blank Ghost post title')
            )
        }
        if (typeof content.html === 'string' && content.html.trim().length === 0) {
            issues.push(
                capabilityIssue('/html', 'ghost.text_blank', 'Enter non-blank Ghost post content')
            )
        }
        if (
            typeof content.custom_excerpt === 'string' &&
            content.custom_excerpt.trim().length === 0
        ) {
            issues.push(
                capabilityIssue(
                    '/custom_excerpt',
                    'ghost.text_blank',
                    'Enter a non-blank excerpt or leave it unset'
                )
            )
        }
        if (content.status !== undefined && !isGhostPostStatus(content.status)) {
            issues.push(
                capabilityIssue(
                    '/status',
                    'ghost.status_invalid',
                    'Choose draft or published for the Ghost post'
                )
            )
        }
        if (Array.isArray(content.tags)) {
            const seen = new Set<string>()
            for (const [index, tag] of content.tags.entries()) {
                if (typeof tag !== 'string') continue
                if (!isGhostTagValid(tag)) {
                    issues.push(
                        capabilityIssue(
                            `/tags/${index}`,
                            'ghost.tag_invalid',
                            'Ghost tags must contain 1 to 191 characters'
                        )
                    )
                    continue
                }
                const normalized = tag.trim().toLowerCase()
                if (seen.has(normalized)) {
                    issues.push(
                        capabilityIssue(
                            `/tags/${index}`,
                            'ghost.tags_duplicate',
                            'Ghost tags must be unique'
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

export function readGhostTitleContent(content: Readonly<Record<string, unknown>>): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readGhostBodyContent(content: Readonly<Record<string, unknown>>): string | null {
    const body = content.html
    return typeof body === 'string' && body.trim().length > 0 ? body : null
}

export type GhostPostOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly status?: GhostPostStatus
              readonly tags?: readonly string[]
              readonly customExcerpt?: string
          }
      }
    | { readonly ok: false; readonly message: string }

export function readGhostPostOptionalContent(
    content: Readonly<Record<string, unknown>>
): GhostPostOptionalContentResult {
    let status: GhostPostStatus | undefined
    if (content.status !== undefined) {
        if (!isGhostPostStatus(content.status)) {
            return { ok: false, message: 'The Ghost post status is invalid' }
        }
        status = content.status
    }

    let tags: readonly string[] | undefined
    if (content.tags !== undefined) {
        if (!Array.isArray(content.tags) || content.tags.some(item => typeof item !== 'string')) {
            return { ok: false, message: 'The Ghost tags list must contain strings only' }
        }
        tags = content.tags as string[]
    }

    let customExcerpt: string | undefined
    if (content.custom_excerpt !== undefined) {
        if (typeof content.custom_excerpt !== 'string') {
            return { ok: false, message: 'The Ghost excerpt must be a string' }
        }
        customExcerpt = content.custom_excerpt
    }

    return {
        ok: true,
        options: {
            ...(status === undefined ? {} : { status }),
            ...(tags === undefined ? {} : { tags }),
            ...(customExcerpt === undefined ? {} : { customExcerpt }),
        },
    }
}
