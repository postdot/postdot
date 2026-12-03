import {
    DEVTO_MAX_BODY_LENGTH,
    DEVTO_MAX_CANONICAL_URL_LENGTH,
    DEVTO_MAX_SERIES_LENGTH,
    DEVTO_MAX_TAG_LENGTH,
    DEVTO_MAX_TAGS,
    DEVTO_MAX_TITLE_LENGTH,
    devtoEditRequest,
} from '@postdot/devto'

import { editFailure, type ProviderEdit } from '../edit-contract'

function optionalText(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined
}

function validUrl(url: string | null | undefined) {
    if (url == null) return true
    try {
        const parsed = new URL(url)
        return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
    } catch {
        return false
    }
}

export const devtoEdit: ProviderEdit = {
    id: 'devto',
    supportsRemoteEdit: true,
    describe({ content }) {
        return {
            fields: ['title', 'text', 'tags', 'coverUrl', 'canonicalUrl', 'series'],
            content: {
                title: optionalText(content.title),
                text: optionalText(content.body_markdown),
                tags: Array.isArray(content.tags)
                    ? content.tags.filter(tag => typeof tag === 'string')
                    : [],
                canonicalUrl: optionalText(content.canonical_url),
                series: optionalText(content.series),
            },
            maxTextLength: DEVTO_MAX_BODY_LENGTH,
        }
    },
    prepareRequest(target, token, content) {
        if (
            target.destinationType !== 'account' ||
            target.destinationId !== target.externalAccountId ||
            !/^[1-9]\d*$/.test(target.externalId)
        ) {
            return editFailure('invalid_request', 'The recorded DEV article or account is invalid')
        }
        if (content.text !== undefined && !content.text.trim()) {
            return editFailure('invalid_content', 'Enter a body for the DEV article')
        }
        if (
            content.title !== undefined &&
            (!content.title.trim() || content.title.length > DEVTO_MAX_TITLE_LENGTH)
        ) {
            return editFailure(
                'invalid_content',
                `Enter a title of 1 to ${DEVTO_MAX_TITLE_LENGTH} characters`
            )
        }
        if (
            content.tags !== undefined &&
            (content.tags.length > DEVTO_MAX_TAGS ||
                new Set(content.tags.map(tag => tag.toLowerCase())).size !== content.tags.length ||
                content.tags.some(
                    tag => !/^[a-z0-9]+$/i.test(tag) || tag.length > DEVTO_MAX_TAG_LENGTH
                ))
        ) {
            return editFailure(
                'invalid_content',
                'Use up to four DEV tags of 1 to 30 letters or digits each'
            )
        }
        if (
            !validUrl(content.coverUrl) ||
            !validUrl(content.canonicalUrl) ||
            (content.canonicalUrl?.length ?? 0) > DEVTO_MAX_CANONICAL_URL_LENGTH
        ) {
            return editFailure(
                'invalid_content',
                'Enter valid HTTP or HTTPS links for the cover and canonical URL'
            )
        }
        if ((content.series?.length ?? 0) > DEVTO_MAX_SERIES_LENGTH) {
            return editFailure(
                'invalid_content',
                `Use at most ${DEVTO_MAX_SERIES_LENGTH} characters for the DEV series`
            )
        }
        return devtoEditRequest(target.externalId, token, content)
    },
}
