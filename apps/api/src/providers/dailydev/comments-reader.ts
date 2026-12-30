import { createNetworkControlledFetcher } from '@postdot/custom-http'
import {
    createDailydevCommentsReader as createApiCommentsReader,
    isDailydevId,
    type DailydevCommentsReader,
    type DailydevCommentThreadRead,
} from '@postdot/dailydev'

import type { PublicationCommentSnapshot } from '../comment-snapshot'
import { connectedCommentsReader, unavailableComments } from '../connected-comments-reader'

export function presentDailydevComments(
    read: DailydevCommentThreadRead,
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

export function createDailydevCommentsReader(
    reader: DailydevCommentsReader = createApiCommentsReader({
        fetcher: createNetworkControlledFetcher(),
    })
) {
    return connectedCommentsReader({
        id: 'dailydev' as const,
        validRoot: isDailydevId,
        async access() {
            return 'ok'
        },
        async read(context, connection, at) {
            const secrets =
                await context.publisher?.credentialStore.resolvePublisherCredentialSecrets(
                    context.projectId,
                    connection.credentialId
                )
            if (!secrets?.accessToken.trim()) {
                return unavailableComments(context.externalId, at, 'not_authorized')
            }
            const read = await reader.readPostComments({
                apiKey: secrets.accessToken,
                postId: context.externalId,
            })
            return presentDailydevComments(read, at)
        },
    })
}
