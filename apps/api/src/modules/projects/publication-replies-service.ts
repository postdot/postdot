import { processNextExternalEffect, type ExternalEffectOutcome } from '@postdot/core'
import {
    createAccessStore,
    createManualStore,
    createPublicationReplyStore,
    verifyPublishedDestination,
    type DatabaseHandle,
    type ProjectInboxComment,
    type PublicationReplyWork,
    type PublisherConnection,
} from '@postdot/db'
import { Value } from 'typebox/value'

import type { EngagementContext } from '../../providers/engagement-contract'
import { providerEngagement } from '../../providers/engagement-registry'
import { providerReplyPolicies } from '../../providers/registry'
import { replyPolicy } from '../../providers/registry'
import type { PublisherRuntime } from '../publishers/runtime'
import { publicationCommentSnapshotSchema } from './publication-comments-models'

export function createPublicationRepliesService(options: {
    database: DatabaseHandle
    publisher: PublisherRuntime
    now?: () => number
    restoreSession?: EngagementContext['restoreSession']
    contextFetcher?: EngagementContext['contextFetcher']
    performReply?: (
        work: PublicationReplyWork,
        signal: AbortSignal
    ) => Promise<ExternalEffectOutcome>
    /**
     * Demo mode (Track B): when this resolves true, replies settle locally
     * with a simulated receipt and no provider is ever contacted, regardless
     * of the publication's external id format.
     */
    readonly isDemoProject?: (projectId: string) => Promise<boolean>
}) {
    const store = createPublicationReplyStore(options.database, {
        policies: providerReplyPolicies,
    })
    const access = createAccessStore(options.database)
    const manual = createManualStore(options.database)
    const now = options.now ?? Date.now
    async function identity(projectId: string, publicationId: string, subjectId: string) {
        const editor = await manual.getPublicationEditorState(projectId, publicationId, subjectId)
        if (!editor || editor.publication.state !== 'published' || !editor.publication.externalId)
            return null
        const execution = editor.profile.profile.execution
        if (execution.kind !== 'built_in') return null
        const source = resolveSource(
            execution.contractId,
            editor.publication.externalId,
            editor.publication.externalUrl,
            editor.publication.channelId
        )
        if (!source) return null
        const removal = editor.publication.remoteRemoval
        return {
            ...source,
            replyAllowed:
                editor.publication.deliveryMode === 'automatic' &&
                (!removal || removal.state === 'failed'),
        }
    }

    function resolveSource(
        provider: string,
        externalId: string,
        externalUrl: string | null,
        channelId: string
    ) {
        const policy = replyPolicy(provider)
        const source = providerEngagement(provider)?.resolveReply(externalId, externalUrl)
        return source && policy
            ? {
                  providerId: policy.id,
                  rootUri: source.rootUri,
                  did: source.accountId,
                  origin: source.origin,
                  channelId,
              }
            : null
    }

    async function connection(projectId: string, publicationId: string, subjectId: string) {
        const source = await identity(projectId, publicationId, subjectId)
        if (!source?.replyAllowed) return { kind: 'unavailable' as const }
        const verified = await verifyPublishedDestination(
            options.database,
            projectId,
            publicationId,
            source.channelId
        )
        if (!verified.ok) return { kind: 'destination_changed' as const }
        const connected = await options.publisher.publisherStore.getPublisherConnection(
            projectId,
            source.channelId,
            subjectId
        )
        return checkConnection(source, connected)
    }

    async function checkConnection(
        source: NonNullable<ReturnType<typeof resolveSource>>,
        connected: PublisherConnection | null
    ) {
        if (
            !connected ||
            connected.state !== 'active' ||
            connected.kind !== source.providerId ||
            connected.providerId !== source.providerId ||
            (!providerEngagement(source.providerId)?.allowsDelegatedDestination &&
                (connected.destination?.id ?? connected.externalAccountId) !==
                    connected.externalAccountId)
        )
            return { kind: 'unavailable' as const }
        const identityFailure = replyPolicy(source.providerId)?.identityFailure(
            {
                rootUri: source.rootUri,
                accountId: source.did ?? '',
                instanceOrigin: source.origin,
            },
            {
                accountId: connected.externalAccountId,
                endpointUrl: connected.endpointUrl,
                scopes: JSON.stringify(connected.scopes),
            }
        )
        if (identityFailure === 'account') return { kind: 'destination_changed' as const }
        if (identityFailure) return { kind: 'unavailable' as const }
        const canReply = providerEngagement(source.providerId)?.canReply
        if (canReply && !(await canReply(options.publisher, connected)))
            return { kind: 'unavailable' as const }
        return { kind: 'ready' as const, source, connected }
    }
    async function perform(
        work: PublicationReplyWork,
        signal: AbortSignal
    ): Promise<ExternalEffectOutcome> {
        let dispatched = false
        try {
            if (
                options.isDemoProject !== undefined &&
                (await options.isDemoProject(work.projectId))
            ) {
                return {
                    type: 'published',
                    externalId: `demo-${work.id}`,
                    externalUrl: `demo://postdot.demo/replies/${work.id}`,
                }
            }
            const author = await options.database.sql
                .statement<{ subjectId: string | null }, [string, string]>(
                    'select subject_id as subjectId from actors where project_id = ?1 and id = ?2'
                )
                .get(work.projectId, work.actorId)
            const pinned = author?.subjectId
                ? await connection(work.projectId, work.publicationId, author.subjectId)
                : { kind: 'unavailable' as const }
            if (pinned.kind === 'destination_changed') {
                return failed('The confirmed publication does not belong to the connected account')
            }
            if (
                pinned.kind !== 'ready' ||
                pinned.connected.id !== work.connectionId ||
                pinned.connected.credentialId !== work.credentialId ||
                pinned.source.providerId !== work.providerId ||
                pinned.source.rootUri !== work.rootUri ||
                pinned.connected.externalAccountId !== work.accountId ||
                pinned.source.origin !== work.instanceOrigin ||
                !(await store.claimCurrent(work, now()))
            )
                return failed('The original account or editor access is no longer available')
            if (options.performReply) {
                dispatched = true
                return await options.performReply(work, signal)
            }
            const provider = providerEngagement(work.providerId)
            if (!provider) return failed('The reply provider is unavailable')
            const outcome = await provider.reply(work, {
                publisher: options.publisher,
                connection: pinned.connected,
                restoreSession: options.restoreSession,
                contextFetcher: options.contextFetcher,
                signal,
                now: now(),
                stillEligible: async () => await store.claimCurrent(work, now()),
                onDispatch: () => {
                    dispatched = true
                },
            })
            return !dispatched && outcome.type === 'permanent_failure'
                ? { ...outcome, beforeDispatch: true }
                : outcome
        } catch {
            if (dispatched)
                return {
                    type: 'ambiguous',
                    errorMessage: 'The reply outcome could not be confirmed',
                }
            return failed('The connection or reply context could not be prepared')
        }
    }
    async function processDueEvent(projectId?: string): Promise<boolean> {
        const result = await processNextExternalEffect({
            store: store.deliveries,
            projectId,
            actorId: 'publication-reply-worker',
            leaseDuration: 120_000,
            activeEffectPolicy: { renewalIntervalMs: 30_000, timeoutMs: 60_000 },
            retryPolicy: { nextRunAt: () => null },
            createClaimToken: () => crypto.randomUUID(),
            now,
            performExternalEffect: (work, context) => perform(work, context.signal),
        })
        return result.workId !== null
    }
    return {
        store,
        getNextEventAt: store.getNextEventAt,
        async publicationsAllowingReplies(
            projectId: string,
            subjectId: string,
            comments: readonly ProjectInboxComment[]
        ) {
            const ready = new Set<string>()
            const candidates = new Map(
                comments
                    .filter(comment => comment.providerCanReply && comment.replyExternalId)
                    .map(comment => [comment.publicationId, comment])
            )
            if (
                !candidates.size ||
                !(await access.canAccessProject(projectId, subjectId, 'editor'))
            )
                return ready

            // Check each publication once, without loading editors or outgoing history.
            const connections = await options.publisher.publisherStore.listPublisherConnections(
                projectId,
                subjectId
            )
            const byChannel = new Map(
                connections?.map(connection => [connection.channelId, connection])
            )
            for (const [id, comment] of candidates) {
                const connected = byChannel.get(comment.channelId)
                if (!connected || !comment.replyExternalId) continue
                const source = resolveSource(
                    comment.provider,
                    comment.replyExternalId,
                    comment.publicationUrl,
                    comment.channelId
                )
                if (!source || (await checkConnection(source, connected)).kind !== 'ready') continue
                if (!comment.destinationConfirmed) {
                    const destination = await verifyPublishedDestination(
                        options.database,
                        projectId,
                        id,
                        comment.channelId
                    )
                    if (!destination.ok) continue
                }
                ready.add(id)
            }
            return ready
        },
        async list(projectId: string, publicationId: string, subjectId: string, before?: string) {
            const source = await identity(projectId, publicationId, subjectId)
            if (!source) return null
            const page = await store.list(projectId, publicationId, subjectId, before)
            if (!page) return null
            const ready = await connection(projectId, publicationId, subjectId)
            return {
                ...page,
                provider: source.providerId,
                textLimit: replyPolicy(source.providerId)!.textLimit,
                instanceOrigin: source.origin,
                canReply:
                    ready.kind === 'ready' &&
                    (await access.canAccessProject(projectId, subjectId, 'editor')),
                accountName:
                    ready.kind === 'ready'
                        ? (ready.connected.externalAccountName ?? ready.source.did ?? null)
                        : null,
            }
        },
        async create(input: {
            projectId: string
            publicationId: string
            subjectId: string
            requestId: string
            parentUri: string
            text: string
        }) {
            const source = await identity(input.projectId, input.publicationId, input.subjectId)
            if (!source || providerEngagement(source.providerId)?.textValid(input.text) !== true)
                return { kind: 'conflict' as const }
            if (
                !providerEngagement(source.providerId)?.parentAllowed(
                    input.parentUri,
                    source.origin
                )
            )
                return { kind: 'conflict' as const }
            // Retrying an accepted request after a lost HTTP response must return that same request.
            const existing = await store.get(input.requestId)
            if (existing) {
                const page = await store.list(input.projectId, input.publicationId, input.subjectId)
                if (
                    page &&
                    existing.projectId === input.projectId &&
                    existing.publicationId === input.publicationId &&
                    existing.text === input.text &&
                    existing.parentUri === input.parentUri
                ) {
                    const reply = await store.create({
                        ...existing,
                        subjectId: input.subjectId,
                        now: now(),
                    })
                    return reply
                        ? { kind: 'created' as const, reply }
                        : { kind: 'conflict' as const }
                }
                return { kind: 'conflict' as const }
            }
            const ready = await connection(input.projectId, input.publicationId, input.subjectId)
            if (ready.kind === 'destination_changed')
                return { kind: 'destination_changed' as const }
            if (ready.kind !== 'ready') return { kind: 'conflict' as const }
            const snapshot = await options.database.sql
                .statement<{ snapshot: string | null }, [string, string, string]>(
                    'select snapshot_json as snapshot from publication_comment_snapshots where project_id = ?1 and publication_id = ?2 and root_uri = ?3'
                )
                .get(input.projectId, input.publicationId, ready.source.rootUri)
            let includesParent = false
            try {
                const decoded: unknown = JSON.parse(snapshot?.snapshot ?? 'null')
                includesParent =
                    Value.Check(publicationCommentSnapshotSchema, decoded) &&
                    decoded.availability === 'available' &&
                    decoded.rootUri === ready.source.rootUri &&
                    decoded.comments.some(
                        comment =>
                            comment?.id === input.parentUri &&
                            comment.availability === 'available' &&
                            comment.canReply !== false
                    )
            } catch {
                return { kind: 'conflict' as const }
            }
            if (!includesParent) return { kind: 'conflict' as const }
            const reply = await store.create({
                id: input.requestId,
                projectId: input.projectId,
                publicationId: input.publicationId,
                subjectId: input.subjectId,
                text: input.text,
                rootUri: ready.source.rootUri,
                parentUri: input.parentUri,
                connectionId: ready.connected.id,
                credentialId: ready.connected.credentialId,
                providerId: ready.source.providerId,
                instanceOrigin: ready.source.origin,
                accountId: ready.connected.externalAccountId,
                recordKey: providerEngagement(ready.source.providerId)!.recordKey(input.requestId),
                now: now(),
            })
            return reply ? { kind: 'created' as const, reply } : { kind: 'conflict' as const }
        },
        processDueEvent,
        async processDueEvents() {
            await processDueEvent()
        },
    }
}
function failed(errorMessage: string): ExternalEffectOutcome {
    return { type: 'permanent_failure', beforeDispatch: true, effectOccurred: false, errorMessage }
}
export type PublicationRepliesService = ReturnType<typeof createPublicationRepliesService>
