import {
    readRemoteEditResponse,
    type RemoteEditContent,
    type RemoteEditRequest,
} from '@postdot/core'

import { DEVTO_API_ACCEPT, DEVTO_API_BASE_URL } from './contract'

export function devtoEditRequest(
    articleId: string,
    token: string,
    content: RemoteEditContent
): RemoteEditRequest {
    return {
        url: `${DEVTO_API_BASE_URL}/api/articles/${articleId}`,
        method: 'PUT',
        headers: { 'api-key': token, accept: DEVTO_API_ACCEPT },
        body: {
            article: {
                title: content.title,
                body_markdown: content.text,
                tags: content.tags,
                main_image: content.coverUrl,
                canonical_url: content.canonicalUrl,
                series: content.series,
            },
        },
        confirm: async response =>
            String((await readRemoteEditResponse(response)).id) === articleId,
    }
}
