import { verifyPublishedDestination } from '@postdot/db'
import {
    createInstagramCommentsReader as createGraphInstagramCommentsReader,
    hasInstagramCommentPermission,
    INSTAGRAM_GRAPH_ORIGIN,
    instagramFacebookGraphOrigin,
    isInstagramMediaId,
    type InstagramCommentsReader,
    type InstagramCommentThreadRead,
} from '@postdot/instagram'

import type { PublicationCommentSnapshot } from '../comment-snapshot'
import type { CommentReadContext } from '../comments-readers'

export function presentInstagramComments(
    read: InstagramCommentThreadRead,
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
            externalUrl: null,
            ...(comment.canReply === false ? { canReply: false } : {}),
        })),
    }
}

export function resolveInstagramGraphOrigin(providerSession: string | null | undefined): string {
    if (!providerSession) return INSTAGRAM_GRAPH_ORIGIN
    try {
        const session = JSON.parse(providerSession) as { readonly graphOrigin?: unknown } | null
        return session?.graphOrigin === instagramFacebookGraphOrigin
            ? instagramFacebookGraphOrigin
            : INSTAGRAM_GRAPH_ORIGIN
    } catch {
        return INSTAGRAM_GRAPH_ORIGIN
    }
}

export function createInstagramCommentsReader(reader?: InstagramCommentsReader) {
    return {
        id: 'instagram' as const,
        resolve(externalId: string, _externalUrl: string | null, context?: CommentReadContext) {
            if (!isInstagramMediaId(externalId)) return null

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
                    connected.providerId !== 'instagram'
                ) {
                    return { kind: 'reconnect_required' as const }
                }
                if (!hasInstagramCommentPermission(connected.scopes)) {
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
                        const read: InstagramCommentThreadRead = {
                            kind: 'unavailable',
                            rootUri: externalId,
                            availability: 'not_authorized',
                        }
                        return { read, snapshot: presentInstagramComments(read, at) }
                    }
                    const credential =
                        await context.publisher.credentialStore.withPublisherCredentialRefresh(
                            context.projectId,
                            status.connected.credentialId,
                            async credentialContext => {
                                if (!credentialContext?.secrets) return null
                                return {
                                    accessToken: credentialContext.secrets.accessToken,
                                    graphOrigin: resolveInstagramGraphOrigin(
                                        credentialContext.secrets.providerSession
                                    ),
                                }
                            }
                        )
                    if (!credential) {
                        const read: InstagramCommentThreadRead = {
                            kind: 'unavailable',
                            rootUri: externalId,
                            availability: 'not_authorized',
                        }
                        return { read, snapshot: presentInstagramComments(read, at) }
                    }
                    const activeReader =
                        reader ??
                        createGraphInstagramCommentsReader({
                            fetcher: context.publisher.instagramFetcher,
                        })
                    const read = await activeReader.readMediaComments({
                        accessToken: credential.accessToken,
                        mediaId: externalId,
                        graphOrigin: credential.graphOrigin,
                    })
                    return { read, snapshot: presentInstagramComments(read, at) }
                },
            }
        },
    }
}
