import { verifyPublishedDestination } from '@postdot/db'
import {
    createFacebookCommentsReader as createGraphFacebookCommentsReader,
    FACEBOOK_COMMENT_READ_PERMISSIONS,
    facebookPostPageId,
    type FacebookCommentsReader,
    type FacebookCommentThreadRead,
} from '@postdot/facebook'

import type { PublicationCommentSnapshot } from '../comment-snapshot'
import type { CommentReadContext } from '../comments-readers'

export function presentFacebookComments(
    read: FacebookCommentThreadRead,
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
            authorHandle: comment.authorName,
            text: comment.text,
            createdAt: comment.createdAt,
            externalUrl: comment.externalUrl,
        })),
    }
}

function hasFacebookCommentReadScopes(scopes: readonly string[]): boolean {
    return FACEBOOK_COMMENT_READ_PERMISSIONS.every(permission => scopes.includes(permission))
}

export function createFacebookCommentsReader(reader?: FacebookCommentsReader) {
    return {
        id: 'facebook' as const,
        resolve(externalId: string, _externalUrl: string | null, context?: CommentReadContext) {
            const pageId = facebookPostPageId(externalId)
            if (!pageId) return null

            async function checkAccess() {
                if (!context?.publisher) {
                    return { kind: 'reconnect_required' as const }
                }
                if (context.database) {
                    const verified = await verifyPublishedDestination(
                        context.database,
                        context.projectId,
                        context.publicationId,
                        context.channelId
                    )
                    if (!verified.ok) {
                        return { kind: 'destination_changed' as const }
                    }
                }
                const connected = await context.publisher.publisherStore.getPublisherConnection(
                    context.projectId,
                    context.channelId,
                    context.subjectId
                )
                if (
                    !connected ||
                    connected.state !== 'active' ||
                    connected.providerId !== 'facebook'
                ) {
                    return { kind: 'reconnect_required' as const }
                }
                if (connected.externalAccountId !== pageId) {
                    return { kind: 'destination_changed' as const }
                }
                if (!hasFacebookCommentReadScopes(connected.scopes)) {
                    return { kind: 'reconnect_required' as const }
                }
                return { kind: 'ok' as const, connected }
            }

            return {
                rootUri: externalId,
                async accessStatus() {
                    const status = await checkAccess()
                    return status.kind
                },
                async refresh(at: number) {
                    const status = await checkAccess()
                    if (status.kind !== 'ok' || !context?.publisher) {
                        const read: FacebookCommentThreadRead = {
                            kind: 'unavailable',
                            rootUri: externalId,
                            availability: 'not_authorized',
                        }
                        return { read, snapshot: presentFacebookComments(read, at) }
                    }
                    const pageToken =
                        await context.publisher.credentialStore.withPublisherCredentialRefresh(
                            context.projectId,
                            status.connected.credentialId,
                            async credentialContext =>
                                credentialContext?.secrets?.accessToken ?? null
                        )
                    if (!pageToken) {
                        const read: FacebookCommentThreadRead = {
                            kind: 'unavailable',
                            rootUri: externalId,
                            availability: 'not_authorized',
                        }
                        return { read, snapshot: presentFacebookComments(read, at) }
                    }
                    const activeReader =
                        reader ??
                        createGraphFacebookCommentsReader({
                            fetcher: context.publisher.facebookFetcher,
                        })
                    const read = await activeReader.readPostComments({
                        pageToken,
                        postId: externalId,
                    })
                    return { read, snapshot: presentFacebookComments(read, at) }
                },
            }
        },
    }
}
