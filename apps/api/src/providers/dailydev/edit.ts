import {
    DAILYDEV_MAX_BODY_LENGTH,
    DAILYDEV_MAX_TITLE_LENGTH,
    dailydevEditRequest,
    isDailydevId,
} from '@postdot/dailydev'

import { editFailure, type ProviderEdit } from '../edit-contract'

function optionalText(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined
}

export const dailydevEdit: ProviderEdit = {
    id: 'dailydev',
    supportsRemoteEdit: true,
    describe({ content }) {
        if (typeof content.url === 'string' && content.url.length > 0) {
            return { error: 'Shared links cannot be edited on daily.dev' }
        }
        return {
            fields: ['title', 'text'],
            content: {
                title: optionalText(content.title),
                text: optionalText(content.content),
            },
            maxTextLength: DAILYDEV_MAX_BODY_LENGTH,
        }
    },
    prepareRequest(target, token, content) {
        if (
            (target.destinationType !== 'account' && target.destinationType !== 'channel') ||
            !isDailydevId(target.externalId)
        ) {
            return editFailure('invalid_request', 'The recorded daily.dev post is invalid')
        }
        if (typeof target.content.url === 'string' && target.content.url.length > 0) {
            return editFailure('invalid_request', 'Shared links cannot be edited on daily.dev')
        }
        if (
            content.title !== undefined &&
            (!content.title.trim() || content.title.length > DAILYDEV_MAX_TITLE_LENGTH)
        ) {
            return editFailure(
                'invalid_content',
                `Enter a title of 1 to ${DAILYDEV_MAX_TITLE_LENGTH} characters`
            )
        }
        if (
            content.text !== undefined &&
            (!content.text.trim() || content.text.length > DAILYDEV_MAX_BODY_LENGTH)
        ) {
            return editFailure(
                'invalid_content',
                `Enter a body of 1 to ${DAILYDEV_MAX_BODY_LENGTH} characters`
            )
        }
        return dailydevEditRequest(target.externalId, token, content)
    },
}
