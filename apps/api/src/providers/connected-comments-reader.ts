import { verifyPublishedDestination, type PublisherConnection } from '@postdot/db'

import type { PublicationCommentSnapshot } from './comment-snapshot'
import type { CommentReadContext } from './comments-readers'

type AccessStatus = 'ok' | 'reconnect_required' | 'destination_changed' | 'application_disabled'

export function connectedCommentsReader<const Id extends string>(policy: {
    id: Id
    validRoot: (id: string) => boolean
    access: (context: CommentReadContext, connection: PublisherConnection) => Promise<AccessStatus>
    read: (
        context: CommentReadContext,
        connection: PublisherConnection,
        at: number
    ) => Promise<PublicationCommentSnapshot>
}) {
    return {
        id: policy.id,
        resolve(rootUri: string, _externalUrl: string | null, context?: CommentReadContext) {
            if (!policy.validRoot(rootUri)) return null
            // A channel published by hand has no account to read with (ADR-109).
            if (context?.executionMode === 'manual') return null
            async function connection() {
                if (!context?.publisher || !context.database)
                    return { status: 'reconnect_required' as const }
                const verified = await verifyPublishedDestination(
                    context.database,
                    context.projectId,
                    context.publicationId,
                    context.channelId
                )
                if (!verified.ok) return { status: 'destination_changed' as const }
                const connected = await context.publisher.publisherStore.getPublisherConnection(
                    context.projectId,
                    context.channelId,
                    context.subjectId
                )
                if (
                    connected?.providerId !== policy.id ||
                    connected.kind !== policy.id ||
                    connected.state !== 'active'
                )
                    return { status: 'reconnect_required' as const }
                return { status: await policy.access(context, connected), connected }
            }
            return {
                rootUri,
                accessStatus: async () => (await connection()).status,
                async refresh(at: number) {
                    const { status, connected } = await connection()
                    const snapshot =
                        status === 'ok' && connected && context
                            ? await policy.read(context, connected, at)
                            : unavailableComments(rootUri, at, 'not_authorized')
                    const read =
                        snapshot.availability === 'available'
                            ? { kind: 'available' as const }
                            : { kind: 'unavailable' as const, availability: snapshot.availability }
                    return { read, snapshot }
                },
            }
        },
    }
}

export function unavailableComments(
    rootUri: string,
    fetchedAt: number,
    availability: Exclude<PublicationCommentSnapshot['availability'], 'available'>
): PublicationCommentSnapshot {
    return { rootUri, fetchedAt, availability, truncated: false, comments: [] }
}

export function commentReadFailure(status: number) {
    switch (status) {
        case 401:
        case 403:
            return 'not_authorized'
        case 404:
            return 'not_found'
        case 429:
            return 'rate_limited'
        default:
            return 'temporarily_unavailable'
    }
}
