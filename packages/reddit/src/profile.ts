import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    isRedditFlairId,
    isRedditLinkUrl,
    normalizeRedditFlairId,
    normalizeRedditLinkUrl,
} from './auth'
import {
    REDDIT_EXECUTION_CONTRACT_REVISION,
    REDDIT_MAX_FLAIR_ID_LENGTH,
    REDDIT_MAX_TEXT_LENGTH,
    REDDIT_MAX_TITLE_LENGTH,
    REDDIT_MAX_URL_LENGTH,
    REDDIT_PROVIDER,
} from './contract'

export const redditChannelProfile: ChannelProfileDefinition = {
    id: REDDIT_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-reddit-post-v1',
    schemaHash: 'sha256:postdot-reddit-post-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                minLength: 1,
                maxLength: REDDIT_MAX_TITLE_LENGTH,
            },
            text: {
                type: 'string',
                maxLength: REDDIT_MAX_TEXT_LENGTH,
            },
            url: {
                type: 'string',
                title: 'Link URL',
                description:
                    'When set, Postdot submits a link post to this URL instead of a text post.',
                maxLength: REDDIT_MAX_URL_LENGTH,
            },
            flairId: {
                type: 'string',
                title: 'Flair ID',
                description: 'Optional subreddit flair identifier applied to the post.',
                maxLength: REDDIT_MAX_FLAIR_ID_LENGTH,
            },
            nsfw: {
                type: 'boolean',
                title: 'NSFW',
                description: 'Mark the post as not safe for work.',
            },
            spoiler: {
                type: 'boolean',
                title: 'Spoiler',
                description: 'Mark the post as a spoiler.',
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
        required: ['title', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'title', semantic: 'headline', path: '/title' },
        { id: 'text', semantic: 'primary_text', path: '/text' },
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
                acceptedSourceFormats: ['plain_text'],
                maxLength: REDDIT_MAX_TITLE_LENGTH,
            },
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: REDDIT_MAX_TEXT_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: REDDIT_PROVIDER,
        revision: REDDIT_EXECUTION_CONTRACT_REVISION,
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

function hasUsableUrl(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0 && isRedditLinkUrl(value)
}

export const redditChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: REDDIT_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== REDDIT_PROVIDER ||
            profile.execution.revision !== REDDIT_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.title === 'string' && content.title.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/title',
                    'reddit.text_blank',
                    'Enter a non-blank Reddit post title'
                )
            )
        }
        if (content.url !== undefined) {
            if (typeof content.url !== 'string' || content.url.trim().length === 0) {
                issues.push(
                    capabilityIssue(
                        '/url',
                        'reddit.url_invalid',
                        'Enter a link URL or leave the field unset'
                    )
                )
            } else if (!isRedditLinkUrl(content.url)) {
                issues.push(
                    capabilityIssue(
                        '/url',
                        'reddit.url_invalid',
                        'Enter a valid HTTP or HTTPS link URL'
                    )
                )
            }
        }
        const textBlank = typeof content.text !== 'string' || content.text.trim().length === 0
        if (textBlank && !hasUsableUrl(content.url)) {
            issues.push(
                capabilityIssue(
                    '/text',
                    'reddit.text_blank',
                    'Enter non-blank Reddit post text or set a link URL'
                )
            )
        }
        if (
            typeof content.text === 'string' &&
            content.text.trim().length > REDDIT_MAX_TEXT_LENGTH
        ) {
            issues.push(
                capabilityIssue('/text', 'reddit.text_too_long', 'The Reddit post text is too long')
            )
        }
        if (
            content.flairId !== undefined &&
            (typeof content.flairId !== 'string' || !isRedditFlairId(content.flairId))
        ) {
            issues.push(
                capabilityIssue(
                    '/flairId',
                    'reddit.flair_id_invalid',
                    'Enter a valid flair ID or leave the field unset'
                )
            )
        }
        if (content.nsfw !== undefined && typeof content.nsfw !== 'boolean') {
            issues.push(
                capabilityIssue(
                    '/nsfw',
                    'reddit.nsfw_invalid',
                    'The Reddit NSFW option must be true or false'
                )
            )
        }
        if (content.spoiler !== undefined && typeof content.spoiler !== 'boolean') {
            issues.push(
                capabilityIssue(
                    '/spoiler',
                    'reddit.spoiler_invalid',
                    'The Reddit spoiler option must be true or false'
                )
            )
        }

        return issues
    },
}

export function readRedditTitleContent(content: Readonly<Record<string, unknown>>): string | null {
    const title = content.title
    return typeof title === 'string' && title.trim().length > 0 ? title : null
}

export function readRedditTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}

export type RedditPostOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly text?: string
              readonly url?: string
              readonly flairId?: string
              readonly nsfw?: boolean
              readonly spoiler?: boolean
          }
      }
    | { readonly ok: false; readonly message: string }

export function readRedditPostOptionalContent(
    content: Readonly<Record<string, unknown>>
): RedditPostOptionalContentResult {
    let url: string | undefined
    if (content.url !== undefined) {
        if (typeof content.url !== 'string') {
            return { ok: false, message: 'The Reddit link URL must be a string' }
        }
        const trimmed = content.url.trim()
        if (trimmed.length === 0) {
            return { ok: false, message: 'Enter a link URL or leave the field unset' }
        }
        try {
            url = normalizeRedditLinkUrl(trimmed)
        } catch {
            return { ok: false, message: 'Enter a valid HTTP or HTTPS link URL' }
        }
    }

    let text: string | undefined
    if (content.text !== undefined) {
        if (typeof content.text !== 'string') {
            return { ok: false, message: 'The Reddit post text must be a string' }
        }
        if (content.text.trim().length > 0) {
            if (content.text.length > REDDIT_MAX_TEXT_LENGTH) {
                return { ok: false, message: 'The Reddit post text is too long' }
            }
            text = content.text
        }
    }

    if (url === undefined && text === undefined) {
        return { ok: false, message: 'Enter Reddit post text or set a link URL' }
    }

    let flairId: string | undefined
    if (content.flairId !== undefined) {
        if (typeof content.flairId !== 'string') {
            return { ok: false, message: 'The Reddit flair ID must be a string' }
        }
        try {
            flairId = normalizeRedditFlairId(content.flairId)
        } catch {
            return { ok: false, message: 'Enter a valid flair ID or leave the field unset' }
        }
    }

    let nsfw: boolean | undefined
    if (content.nsfw !== undefined) {
        if (typeof content.nsfw !== 'boolean') {
            return { ok: false, message: 'The Reddit NSFW option must be a boolean' }
        }
        nsfw = content.nsfw
    }

    let spoiler: boolean | undefined
    if (content.spoiler !== undefined) {
        if (typeof content.spoiler !== 'boolean') {
            return { ok: false, message: 'The Reddit spoiler option must be a boolean' }
        }
        spoiler = content.spoiler
    }

    return {
        ok: true,
        options: {
            ...(text === undefined ? {} : { text }),
            ...(url === undefined ? {} : { url }),
            ...(flairId === undefined ? {} : { flairId }),
            ...(nsfw === undefined ? {} : { nsfw }),
            ...(spoiler === undefined ? {} : { spoiler }),
        },
    }
}
