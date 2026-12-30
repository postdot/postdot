import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    DAILYDEV_EXECUTION_CONTRACT_REVISION,
    DAILYDEV_MAX_BODY_LENGTH,
    DAILYDEV_MAX_COMMENTARY_LENGTH,
    DAILYDEV_MAX_IMAGES,
    DAILYDEV_MAX_TITLE_LENGTH,
    DAILYDEV_MAX_URL_LENGTH,
    DAILYDEV_PROVIDER,
} from './contract'

const dailydevIdPattern = /^[A-Za-z0-9_-]{1,128}$/

export const dailydevChannelProfile: ChannelProfileDefinition = {
    id: DAILYDEV_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-dailydev-post-v1',
    schemaHash: 'sha256:postdot-dailydev-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                title: 'Title',
                description: 'Title of a written post (up to 250 characters).',
                minLength: 1,
                maxLength: DAILYDEV_MAX_TITLE_LENGTH,
            },
            content: {
                type: 'string',
                title: 'Content',
                description: 'Optional Markdown body of a written post (up to 20,000 characters).',
                minLength: 1,
                maxLength: DAILYDEV_MAX_BODY_LENGTH,
            },
            url: {
                type: 'string',
                title: 'Link URL',
                description: 'HTTP or HTTPS link to share instead of writing a post.',
                minLength: 1,
                maxLength: DAILYDEV_MAX_URL_LENGTH,
            },
            commentary: {
                type: 'string',
                title: 'Commentary',
                description: 'Optional words above a shared link (up to 250 characters).',
                minLength: 1,
                maxLength: DAILYDEV_MAX_COMMENTARY_LENGTH,
            },
            media: {
                type: 'array',
                maxItems: DAILYDEV_MAX_IMAGES,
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
        required: ['media'],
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
        revision: 'dailydev-post-v1',
        textFields: [
            {
                bindingId: 'title',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: DAILYDEV_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'content',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: DAILYDEV_MAX_BODY_LENGTH,
            },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
                maxItems: DAILYDEV_MAX_IMAGES,
                publicUrlRequired: true,
            },
        ],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: DAILYDEV_PROVIDER,
        revision: DAILYDEV_EXECUTION_CONTRACT_REVISION,
    },
}

export function isDailydevId(value: string): boolean {
    return dailydevIdPattern.test(value)
}

export function normalizeDailydevHttpUrl(value: string): string | null {
    if (value.trim().length === 0 || value.length > DAILYDEV_MAX_URL_LENGTH) return null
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

function hasText(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
}

export const dailydevChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: DAILYDEV_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== DAILYDEV_PROVIDER ||
            profile.execution.revision !== DAILYDEV_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []
        const hasTitle = hasText(content.title)
        const hasUrl = hasText(content.url)
        const hasContent = hasText(content.content)
        const hasCommentary = hasText(content.commentary)
        const hasMedia = Array.isArray(content.media) && content.media.length > 0

        if (!hasTitle && !hasUrl) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'dailydev.post_kind_required',
                    'Enter either a written post title or a link URL for daily.dev'
                )
            )
        } else if (hasTitle && hasUrl) {
            issues.push(
                capabilityIssue(
                    '/url',
                    'dailydev.post_kind_conflict',
                    'Choose either a written post title or a shared link URL, not both'
                )
            )
        }

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'dailydev.text_blank',
                    'Enter a non-blank daily.dev post title'
                )
            )
        }
        if (typeof content.content === 'string' && content.content.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/content',
                    'dailydev.text_blank',
                    'Enter non-blank daily.dev Markdown content or leave it unset'
                )
            )
        }
        if (typeof content.commentary === 'string' && content.commentary.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/commentary',
                    'dailydev.text_blank',
                    'Enter non-blank commentary or leave it unset'
                )
            )
        }
        if (hasUrl && normalizeDailydevHttpUrl(content.url as string) === null) {
            issues.push(
                capabilityIssue(
                    '/url',
                    'dailydev.url_invalid',
                    'Enter an HTTP or HTTPS link URL without embedded credentials'
                )
            )
        }
        if (hasUrl && hasContent) {
            issues.push(
                capabilityIssue(
                    '/content',
                    'dailydev.link_field_conflict',
                    'Remove post body content when sharing a link on daily.dev'
                )
            )
        }
        if (hasUrl && hasMedia) {
            issues.push(
                capabilityIssue(
                    '/media',
                    'dailydev.link_field_conflict',
                    'Remove cover media when sharing a link on daily.dev'
                )
            )
        }
        if (hasTitle && hasCommentary) {
            issues.push(
                capabilityIssue(
                    '/commentary',
                    'dailydev.written_field_conflict',
                    'Remove link commentary when publishing a written post on daily.dev'
                )
            )
        }

        return issues
    },
}

export type DailydevPostContent =
    | {
          readonly kind: 'link'
          readonly url: string
          readonly commentary?: string
      }
    | {
          readonly kind: 'written'
          readonly title: string
          readonly content?: string
      }

export type DailydevPostContentResult =
    | { readonly ok: true; readonly post: DailydevPostContent }
    | { readonly ok: false; readonly message: string }

export function readDailydevPostContent(
    content: Readonly<Record<string, unknown>>
): DailydevPostContentResult {
    const rawTitle = content.title
    const rawUrl = content.url
    const rawContent = content.content
    const rawCommentary = content.commentary

    if (rawTitle !== undefined && typeof rawTitle !== 'string') {
        return { ok: false, message: 'The daily.dev post title must be a string' }
    }
    if (rawUrl !== undefined && typeof rawUrl !== 'string') {
        return { ok: false, message: 'The daily.dev link URL must be a string' }
    }
    if (rawContent !== undefined && typeof rawContent !== 'string') {
        return { ok: false, message: 'The daily.dev post content must be a string' }
    }
    if (rawCommentary !== undefined && typeof rawCommentary !== 'string') {
        return { ok: false, message: 'The daily.dev link commentary must be a string' }
    }

    const hasTitle = rawTitle !== undefined && rawTitle.length > 0
    const hasUrl = rawUrl !== undefined && rawUrl.length > 0

    if (!hasTitle && !hasUrl) {
        return {
            ok: false,
            message: 'The execution revision must contain either a daily.dev title or link URL',
        }
    }
    if (hasTitle && hasUrl) {
        return {
            ok: false,
            message: 'A daily.dev post must contain either a title or a link URL, not both',
        }
    }

    if (hasUrl) {
        const normalizedUrl = normalizeDailydevHttpUrl(rawUrl)
        if (normalizedUrl === null) {
            return { ok: false, message: 'The daily.dev link URL is invalid' }
        }
        if (rawContent !== undefined && rawContent.length > 0) {
            return {
                ok: false,
                message: 'A daily.dev shared link post cannot include body content',
            }
        }
        if (rawCommentary !== undefined) {
            if (
                rawCommentary.trim().length === 0 ||
                rawCommentary.length > DAILYDEV_MAX_COMMENTARY_LENGTH
            ) {
                return { ok: false, message: 'The daily.dev link commentary is invalid' }
            }
        }
        return {
            ok: true,
            post: {
                kind: 'link',
                url: normalizedUrl,
                ...(rawCommentary === undefined ? {} : { commentary: rawCommentary }),
            },
        }
    }

    const title = rawTitle!
    if (title.trim().length === 0 || title.length > DAILYDEV_MAX_TITLE_LENGTH) {
        return { ok: false, message: 'The daily.dev post title is invalid' }
    }
    if (rawCommentary !== undefined && rawCommentary.length > 0) {
        return {
            ok: false,
            message: 'A daily.dev written post cannot include link commentary',
        }
    }
    if (rawContent !== undefined) {
        if (rawContent.trim().length === 0 || rawContent.length > DAILYDEV_MAX_BODY_LENGTH) {
            return { ok: false, message: 'The daily.dev post content is invalid' }
        }
    }
    return {
        ok: true,
        post: {
            kind: 'written',
            title,
            ...(rawContent === undefined ? {} : { content: rawContent }),
        },
    }
}
