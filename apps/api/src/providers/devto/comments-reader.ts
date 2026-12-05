import {
    createDevtoCommentsReader as createForemCommentsReader,
    isDevtoArticleId,
    type DevtoCommentsReader,
    type DevtoCommentThreadRead,
} from '@postdot/devto'

import type { PublicationCommentSnapshot } from '../comment-snapshot'

export function presentDevtoComments(
    read: DevtoCommentThreadRead,
    fetchedAt: number
): PublicationCommentSnapshot {
    if (read.kind === 'unavailable') {
        return {
            fetchedAt,
            rootUri: read.rootUri,
            availability: read.availability,
            truncated: false,
            comments: [],
        }
    }
    return {
        fetchedAt,
        rootUri: read.rootUri,
        availability: 'available',
        truncated: read.truncated,
        comments: read.comments.map(comment => ({
            id: comment.id,
            parentUri: comment.parentUri,
            depth: comment.depth,
            availability: 'available' as const,
            authorDid: comment.authorId,
            authorHandle: comment.authorHandle,
            text: comment.text,
            createdAt: comment.createdAt,
            externalUrl: comment.externalUrl,
        })),
    }
}

export function createDevtoCommentsReader(
    reader: DevtoCommentsReader = createForemCommentsReader()
) {
    return {
        id: 'devto' as const,
        resolve(externalId: string, _externalUrl: string | null) {
            if (!isDevtoArticleId(externalId)) return null
            return {
                rootUri: externalId,
                async refresh(at: number) {
                    const read = await reader.readArticleComments({ articleId: externalId })
                    return { read, snapshot: presentDevtoComments(read, at) }
                },
            }
        },
    }
}
