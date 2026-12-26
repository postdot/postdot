import {
    createDomainEvent,
    requireNonBlank,
    requireTimestamp,
    type PublicationRemoteRemoval,
    type PublicationRemoteRemovalState,
    type PublicationState,
    type RemoteRemovalOutcome,
} from '@postdot/core'

import { verifyPublishedDestination, type ChannelDestinationIdentity } from './channel-destination'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { createPublicationPlatformReviewStore } from './publication-platform-review-store'
import { createPublicationThreadStore } from './publication-thread-store'

export interface RemoteRemovalItem {
    readonly externalId: string
    readonly executionRevisionId?: string
    readonly threadPosition?: number
}

export interface ClaimedRemoteRemoval {
    readonly projectId: string
    readonly publicationId: string
    readonly postId: string
    readonly channelId: string
    readonly deliveryMode: 'manual' | 'automatic'
    readonly publishedAt: number | null
    readonly externalId: string | null
    readonly externalUrl: string | null
    readonly claimToken: string
    readonly actorId: string
    readonly actorDisplayName: string
    readonly items: readonly RemoteRemovalItem[]
    /**
     * The channel destination verified at claim time to be the one that published this version.
     * Null when the channel has no connection; the removal then fails with a reconnect prompt.
     */
    readonly destination: ChannelDestinationIdentity | null
}

export type ClaimRemoteRemovalResult =
    | { readonly kind: 'not_found' }
    | { readonly kind: 'project_inactive' }
    | { readonly kind: 'forbidden' }
    | { readonly kind: 'not_published'; readonly state: PublicationState }
    | { readonly kind: 'already_removed'; readonly remoteRemoval: PublicationRemoteRemoval }
    | { readonly kind: 'in_progress' | 'platform_review_required' }
    | { readonly kind: 'external_id_mismatch' }
    | { readonly kind: 'missing_external_id' }
    | { readonly kind: 'destination_changed' }
    | { readonly kind: 'claimed'; readonly claim: ClaimedRemoteRemoval }

interface PublicationRemovalRow {
    readonly id: string
    readonly projectId: string
    readonly postId: string
    readonly channelId: string
    readonly deliveryMode: 'manual' | 'automatic'
    readonly state: PublicationState
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly externalId: string | null
    readonly externalUrl: string | null
    readonly remoteRemovalState: PublicationRemoteRemovalState | null
    readonly remoteRemovedAt: number | null
    readonly remoteRemovedByActorId: string | null
    readonly remoteRemovedByDisplayName: string | null
    readonly remoteRemovalError: string | null
    readonly remoteRemovalErrorCode: string | null
    readonly remoteRemovalRequiresReconnect: number | boolean | null
    readonly remoteRemovalClaimToken: string | null
    readonly remoteRemovalLeaseExpiresAt: number | null
    readonly remoteRemovalEffectStartedAt: number | null
    readonly remoteRemovalRequestedAt: number | null
    readonly remoteRemovalRequestedByActorId: string | null
}

function toRemoteRemoval(row: PublicationRemovalRow): PublicationRemoteRemoval | null {
    if (!row.remoteRemovalState) return null
    return {
        state: row.remoteRemovalState,
        removedAt: row.remoteRemovedAt ?? null,
        removedBy: row.remoteRemovedByActorId
            ? {
                  id: row.remoteRemovedByActorId,
                  displayName: row.remoteRemovedByDisplayName ?? row.remoteRemovedByActorId,
              }
            : null,
        errorMessage: row.remoteRemovalError ?? null,
        errorCode: row.remoteRemovalErrorCode,
        requiresReconnect: Boolean(row.remoteRemovalRequiresReconnect),
        requestedAt: row.remoteRemovalRequestedAt ?? null,
    }
}

export function createPublicationRemoteRemovalStore(
    database: DatabaseHandle,
    options: { readonly createId?: () => string } = {}
) {
    const sql = database.sql
    const createId = options.createId ?? (() => crypto.randomUUID())
    const journal = createEventJournalStore(database)
    const review = createPublicationPlatformReviewStore(database)
    const threadStore = createPublicationThreadStore(database)

    const loadPublicationStatement = sql.statement<
        PublicationRemovalRow,
        [projectId: string, publicationId: string]
    >(`
        select publications.id,
               publications.project_id as "projectId",
               publications.post_id as "postId",
               publications.channel_id as "channelId",
               publications.delivery_mode as "deliveryMode",
               publications.state,
               publications.scheduled_at as "scheduledAt",
               publications.published_at as "publishedAt",
               publications.external_id as "externalId",
               publications.external_url as "externalUrl",
               publications.remote_removal_state as "remoteRemovalState",
               publications.remote_removed_at as "remoteRemovedAt",
               publications.remote_removed_by_actor_id as "remoteRemovedByActorId",
               (select a.display_name from actors a where a.project_id = publications.project_id and a.id = publications.remote_removed_by_actor_id) as "remoteRemovedByDisplayName",
               publications.remote_removal_error as "remoteRemovalError",
               publications.remote_removal_error_code as "remoteRemovalErrorCode",
               publications.remote_removal_requires_reconnect as "remoteRemovalRequiresReconnect",
               publications.remote_removal_claim_token as "remoteRemovalClaimToken",
               publications.remote_removal_lease_expires_at as "remoteRemovalLeaseExpiresAt",
               publications.remote_removal_effect_started_at as "remoteRemovalEffectStartedAt",
               publications.remote_removal_requested_at as "remoteRemovalRequestedAt",
               publications.remote_removal_requested_by_actor_id as "remoteRemovalRequestedByActorId"
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        where publications.project_id = ?1
          and publications.id = ?2
          and posts.deleted_at is null
    `)

    const importedReplies = async (projectId: string, publicationId: string) => {
        const row = await sql
            .statement<{ readonly json: string | null }, [string, string]>(
                'select imported_messages_json as "json" from publications where project_id = ?1 and id = ?2'
            )
            .get(projectId, publicationId)
        return (JSON.parse(row?.json ?? '[]') as { readonly externalId: string }[]).map(
            message => message.externalId
        )
    }

    const loadProjectPolicyStatement = sql.statement<
        { readonly editorsRemovePublishedPosts: number; readonly lifecycleState: string | null },
        [projectId: string]
    >(`
        select projects.editors_remove_published_posts as "editorsRemovePublishedPosts",
               resource_lifecycles.state as "lifecycleState"
        from projects
        left join resource_lifecycles
            on resource_lifecycles.kind = 'project'
           and resource_lifecycles.resource_id = projects.id
        where projects.id = ?1
    `)

    const loadActorBySubjectStatement = sql.statement<
        { readonly id: string; readonly displayName: string },
        [projectId: string, subjectId: string]
    >(`
        select id, display_name as "displayName"
        from actors
        where project_id = ?1
          and subject_id = ?2
        limit 1
    `)

    const listExpiredClaimsStatement = sql.statement<PublicationRemovalRow, [now: number]>(`
        select publications.id,
               publications.project_id as "projectId",
               publications.post_id as "postId",
               publications.channel_id as "channelId",
               publications.delivery_mode as "deliveryMode",
               publications.state,
               publications.scheduled_at as "scheduledAt",
               publications.published_at as "publishedAt",
               publications.external_id as "externalId",
               publications.external_url as "externalUrl",
               publications.remote_removal_state as "remoteRemovalState",
               publications.remote_removed_at as "remoteRemovedAt",
               publications.remote_removed_by_actor_id as "remoteRemovedByActorId",
               null as "remoteRemovedByDisplayName",
               publications.remote_removal_error as "remoteRemovalError",
               publications.remote_removal_error_code as "remoteRemovalErrorCode",
               publications.remote_removal_requires_reconnect as "remoteRemovalRequiresReconnect",
               publications.remote_removal_claim_token as "remoteRemovalClaimToken",
               publications.remote_removal_lease_expires_at as "remoteRemovalLeaseExpiresAt",
               publications.remote_removal_effect_started_at as "remoteRemovalEffectStartedAt",
               publications.remote_removal_requested_at as "remoteRemovalRequestedAt",
               publications.remote_removal_requested_by_actor_id as "remoteRemovalRequestedByActorId"
        from publications
        where remote_removal_state = 'running'
          and remote_removal_lease_expires_at is not null
          and remote_removal_lease_expires_at < ?1
    `)

    async function recoverOneExpired(row: PublicationRemovalRow, now: number): Promise<boolean> {
        const ambiguous = row.remoteRemovalEffectStartedAt !== null
        const nextState = ambiguous ? 'ambiguous' : 'failed'
        const errorMessage = ambiguous
            ? 'The platform removal attempt expired before completing. Check the platform and review the outcome'
            : 'The platform removal attempt expired before contacting the platform'

        const updated = await sql
            .statement<
                never,
                [
                    nextState: string,
                    errorMessage: string,
                    now: number,
                    projectId: string,
                    publicationId: string,
                    claimToken: string | null,
                ]
            >(`
                update publications
                set remote_removal_state = ?1,
                    remote_removal_error = ?2,
                    remote_removal_error_code = null,
                    remote_removal_requires_reconnect = 0,
                    remote_removal_claim_token = null,
                    remote_removal_lease_expires_at = null,
                    remote_removal_effect_started_at = null,
                    updated_at = ?3
                where project_id = ?4
                  and id = ?5
                  and remote_removal_state = 'running'
                  and remote_removal_claim_token = ?6
            `)
            .run(nextState, errorMessage, now, row.projectId, row.id, row.remoteRemovalClaimToken)

        if (updated.changes !== 1) return false

        const actorId = row.remoteRemovalRequestedByActorId
        if (actorId) {
            await journal.append(
                createDomainEvent({
                    id: createId(),
                    projectId: row.projectId,
                    actorId,
                    name: ambiguous
                        ? 'publication.removal_ambiguous'
                        : 'publication.removal_failed',
                    version: 1,
                    subject: { type: 'publication', id: row.id },
                    payload: {
                        postId: row.postId,
                        channelId: row.channelId,
                        deliveryMode: row.deliveryMode,
                        reason: 'lease_expired',
                        errorMessage,
                    },
                    occurredAt: now,
                })
            )
        }
        recordDatabaseCommitProject(database, row.projectId)
        return true
    }

    const recoverExpiredClaimsTx = defineTransaction(database, async (now: number) => {
        const timestamp = requireTimestamp(now, 'now')
        const expired = await listExpiredClaimsStatement.all(timestamp)
        const recovered: string[] = []
        for (const row of expired) {
            if (await recoverOneExpired(row, timestamp)) recovered.push(row.id)
        }
        return recovered
    })

    const claimRemovalTx = defineTransaction(
        database,
        async (input: {
            readonly projectId: string
            readonly publicationId: string
            readonly subjectId: string
            readonly actorRole: 'owner' | 'editor'
            readonly claimToken: string
            readonly now: number
            readonly leaseDurationMs: number
            readonly expectedExternalId?: string
            readonly acceptsPublicationId?: boolean
        }): Promise<ClaimRemoteRemovalResult> => {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const publicationId = requireNonBlank(input.publicationId, 'publicationId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const now = requireTimestamp(input.now, 'now')

            const policy = await loadProjectPolicyStatement.get(projectId)
            if (!policy) return { kind: 'not_found' }
            if (policy.lifecycleState !== null && policy.lifecycleState !== 'active') {
                return { kind: 'project_inactive' }
            }
            if (input.actorRole !== 'owner' && Number(policy.editorsRemovePublishedPosts) !== 1) {
                return { kind: 'forbidden' }
            }

            const actor = await loadActorBySubjectStatement.get(projectId, input.subjectId)
            if (!actor) return { kind: 'not_found' }

            await sql
                .statement(`
                update publications set updated_at = updated_at where project_id = ?1 and id = ?2
            `)
                .run(projectId, publicationId)
            let row = await loadPublicationStatement.get(projectId, publicationId)
            if (!row) return { kind: 'not_found' }

            if (
                row.remoteRemovalState === 'running' &&
                row.remoteRemovalLeaseExpiresAt !== null &&
                row.remoteRemovalLeaseExpiresAt < now
            ) {
                await recoverOneExpired(row, now)
                row = (await loadPublicationStatement.get(projectId, publicationId))!
            }

            if (row.state !== 'published') {
                return { kind: 'not_published', state: row.state }
            }
            if (row.remoteRemovalState === 'removed') {
                return { kind: 'already_removed', remoteRemoval: toRemoteRemoval(row)! }
            }
            if (
                row.remoteRemovalState === 'ambiguous' ||
                (await review.hasUncertainWrite(projectId, publicationId))
            ) {
                return { kind: 'platform_review_required' }
            }
            if (row.remoteRemovalState === 'running') {
                return { kind: 'in_progress' }
            }
            if (
                input.expectedExternalId !== undefined &&
                row.externalId !== input.expectedExternalId
            ) {
                return { kind: 'external_id_mismatch' }
            }

            const activeComment = await sql
                .statement<{ id: string }, [string, string, number]>(`
                    select id from publication_comment_replies
                    where project_id = ?1 and publication_id = ?2
                      and state = 'running' and lease_expires_at > ?3
                    union all
                    select id from publication_first_comments
                    where project_id = ?1 and publication_id = ?2
                      and state = 'running' and lease_expires_at > ?3
                    limit 1
                `)
                .get(projectId, publicationId, now)
            if (activeComment) return { kind: 'in_progress' }

            const verified = await verifyPublishedDestination(
                database,
                projectId,
                publicationId,
                row.channelId
            )
            if (!verified.ok) return { kind: 'destination_changed' }

            const threadMessages = await threadStore.listPublication(projectId, publicationId)
            const items: RemoteRemovalItem[] = []
            if (threadMessages.length > 0) {
                for (const message of threadMessages) {
                    if (
                        message.state === 'confirmed' &&
                        message.externalId &&
                        (message.remoteRemovedAt === null || message.remoteRemovedAt === undefined)
                    ) {
                        items.push({
                            externalId: message.externalId,
                            executionRevisionId: message.executionRevisionId,
                            threadPosition: message.position,
                        })
                    }
                }
            } else if (row.externalId && row.externalId.trim().length > 0) {
                items.push({ externalId: row.externalId })
                // An imported thread leaves the network whole, as one published from here.
                for (const externalId of await importedReplies(projectId, publicationId))
                    items.push({ externalId })
            }

            if (items.length === 0) {
                if (threadMessages.some(message => message.remoteRemovedAt)) {
                    // Every confirmed thread message was already removed on a previous attempt.
                    await sql
                        .statement<
                            never,
                            [now: number, actorId: string, projectId: string, publicationId: string]
                        >(`
                            update publications
                            set remote_removal_state = 'removed',
                                remote_removed_at = coalesce(remote_removed_at, ?1),
                                remote_removed_by_actor_id = coalesce(remote_removed_by_actor_id, ?2),
                                remote_removal_error = null,
                                remote_removal_error_code = null,
                                remote_removal_requires_reconnect = 0,
                                remote_removal_claim_token = null,
                                remote_removal_lease_expires_at = null,
                                remote_removal_effect_started_at = null,
                                updated_at = ?1
                            where project_id = ?3
                              and id = ?4
                        `)
                        .run(now, actor.id, projectId, publicationId)
                    const refreshed = (await loadPublicationStatement.get(
                        projectId,
                        publicationId
                    ))!
                    return { kind: 'already_removed', remoteRemoval: toRemoteRemoval(refreshed)! }
                }
                if (!input.acceptsPublicationId || threadMessages.length > 0) {
                    return { kind: 'missing_external_id' }
                }
            }

            const leaseExpiresAt = now + Math.max(1_000, input.leaseDurationMs)
            const claimed = await sql
                .statement<
                    never,
                    [
                        claimToken: string,
                        leaseExpiresAt: number,
                        now: number,
                        actorId: string,
                        projectId: string,
                        publicationId: string,
                    ]
                >(`
                    update publications
                    set remote_removal_state = 'running',
                        remote_removal_claim_token = ?1,
                        remote_removal_lease_expires_at = ?2,
                        remote_removal_effect_started_at = null,
                        remote_removal_error = null,
                        remote_removal_error_code = null,
                        remote_removal_requires_reconnect = 0,
                        remote_removal_requested_at = ?3,
                        remote_removal_requested_by_actor_id = ?4,
                        updated_at = ?3
                    where project_id = ?5
                      and id = ?6
                      and state = 'published'
                      and remote_edit_claim_token is null and remote_pin_claim_token is null
                      and (remote_removal_state is null or remote_removal_state = 'failed')
                `)
                .run(claimToken, leaseExpiresAt, now, actor.id, projectId, publicationId)

            if (claimed.changes !== 1) return { kind: 'in_progress' }
            recordDatabaseCommitProject(database, projectId)

            return {
                kind: 'claimed',
                claim: {
                    projectId,
                    publicationId,
                    postId: row.postId,
                    channelId: row.channelId,
                    deliveryMode: row.deliveryMode,
                    publishedAt: row.publishedAt,
                    externalId: row.externalId,
                    externalUrl: row.externalUrl,
                    claimToken,
                    actorId: actor.id,
                    actorDisplayName: actor.displayName,
                    items,
                    destination: verified.destination,
                },
            }
        }
    )

    const finalizeRemovalTx = defineTransaction(
        database,
        async (input: {
            readonly projectId: string
            readonly publicationId: string
            readonly claimToken: string
            readonly actorId: string
            readonly now: number
            readonly outcome: RemoteRemovalOutcome
        }): Promise<PublicationRemoteRemoval | null> => {
            const now = requireTimestamp(input.now, 'now')
            const row = await loadPublicationStatement.get(input.projectId, input.publicationId)
            if (
                !row ||
                row.remoteRemovalState !== 'running' ||
                row.remoteRemovalClaimToken !== input.claimToken
            ) {
                return null
            }

            if (input.outcome.type === 'removed') {
                const updated = await sql
                    .statement<
                        never,
                        [
                            now: number,
                            actorId: string,
                            projectId: string,
                            publicationId: string,
                            claimToken: string,
                        ]
                    >(`
                        update publications
                        set remote_removal_state = 'removed',
                            remote_removed_at = ?1,
                            remote_removed_by_actor_id = ?2,
                            remote_removal_error = null,
                            remote_removal_error_code = null,
                            remote_removal_requires_reconnect = 0,
                            remote_removal_claim_token = null,
                            remote_removal_lease_expires_at = null,
                            remote_removal_effect_started_at = null,
                            updated_at = ?1
                        where project_id = ?3
                          and id = ?4
                          and remote_removal_state = 'running'
                          and remote_removal_claim_token = ?5
                    `)
                    .run(now, input.actorId, input.projectId, input.publicationId, input.claimToken)
                if (updated.changes !== 1) return null

                await journal.append(
                    createDomainEvent({
                        id: createId(),
                        projectId: input.projectId,
                        actorId: input.actorId,
                        name: 'publication.removed',
                        version: 1,
                        subject: { type: 'publication', id: input.publicationId },
                        payload: {
                            postId: row.postId,
                            channelId: row.channelId,
                            deliveryMode: row.deliveryMode,
                            scheduledAt: row.scheduledAt,
                            externalId: row.externalId,
                            externalUrl: row.externalUrl,
                            alreadyGone: Boolean(input.outcome.alreadyGone),
                        },
                        occurredAt: now,
                    })
                )
            } else if (input.outcome.type === 'ambiguous') {
                const updated = await sql
                    .statement<
                        never,
                        [
                            errorMessage: string,
                            now: number,
                            projectId: string,
                            publicationId: string,
                            claimToken: string,
                        ]
                    >(`
                        update publications
                        set remote_removal_state = 'ambiguous',
                            remote_removal_error = ?1,
                            remote_removal_error_code = null,
                            remote_removal_requires_reconnect = 0,
                            remote_removal_claim_token = null,
                            remote_removal_lease_expires_at = null,
                            remote_removal_effect_started_at = null,
                            updated_at = ?2
                        where project_id = ?3
                          and id = ?4
                          and remote_removal_state = 'running'
                          and remote_removal_claim_token = ?5
                    `)
                    .run(
                        input.outcome.errorMessage,
                        now,
                        input.projectId,
                        input.publicationId,
                        input.claimToken
                    )
                if (updated.changes !== 1) return null

                await journal.append(
                    createDomainEvent({
                        id: createId(),
                        projectId: input.projectId,
                        actorId: input.actorId,
                        name: 'publication.removal_ambiguous',
                        version: 1,
                        subject: { type: 'publication', id: input.publicationId },
                        payload: {
                            postId: row.postId,
                            channelId: row.channelId,
                            deliveryMode: row.deliveryMode,
                            code: input.outcome.code,
                            errorMessage: input.outcome.errorMessage,
                        },
                        occurredAt: now,
                    })
                )
            } else {
                const requiresReconnect =
                    input.outcome.type === 'permanent_failure' &&
                    (input.outcome.code === 'reconnect_required' ||
                        input.outcome.code === 'authentication_required' ||
                        input.outcome.code === 'delete_permission_required')
                        ? 1
                        : 0
                const updated = await sql
                    .statement<
                        never,
                        [
                            errorMessage: string,
                            requiresReconnect: number,
                            now: number,
                            projectId: string,
                            publicationId: string,
                            claimToken: string,
                            errorCode: string,
                        ]
                    >(`
                        update publications
                        set remote_removal_state = 'failed',
                            remote_removal_error = ?1,
                            remote_removal_error_code = ?7,
                            remote_removal_requires_reconnect = ?2,
                            remote_removal_claim_token = null,
                            remote_removal_lease_expires_at = null,
                            remote_removal_effect_started_at = null,
                            updated_at = ?3
                        where project_id = ?4
                          and id = ?5
                          and remote_removal_state = 'running'
                          and remote_removal_claim_token = ?6
                    `)
                    .run(
                        input.outcome.errorMessage,
                        requiresReconnect,
                        now,
                        input.projectId,
                        input.publicationId,
                        input.claimToken,
                        input.outcome.code
                    )
                if (updated.changes !== 1) return null

                await journal.append(
                    createDomainEvent({
                        id: createId(),
                        projectId: input.projectId,
                        actorId: input.actorId,
                        name: 'publication.removal_failed',
                        version: 1,
                        subject: { type: 'publication', id: input.publicationId },
                        payload: {
                            postId: row.postId,
                            channelId: row.channelId,
                            deliveryMode: row.deliveryMode,
                            code: input.outcome.code,
                            requiresReconnect: requiresReconnect === 1,
                            errorMessage: input.outcome.errorMessage,
                        },
                        occurredAt: now,
                    })
                )
            }

            recordDatabaseCommitProject(database, input.projectId)
            const refreshed = await loadPublicationStatement.get(
                input.projectId,
                input.publicationId
            )
            return refreshed ? toRemoteRemoval(refreshed) : null
        }
    )

    return {
        recoverExpiredClaims: (now: number) => recoverExpiredClaimsTx.immediate(now),
        claimRemoval: (input: Parameters<typeof claimRemovalTx.immediate>[0]) =>
            claimRemovalTx.immediate(input),
        finalizeRemoval: (input: Parameters<typeof finalizeRemovalTx.immediate>[0]) =>
            finalizeRemovalTx.immediate(input),

        async isClaimActive(
            projectId: string,
            publicationId: string,
            claimToken: string,
            now: number
        ): Promise<boolean> {
            const row = await sql
                .statement<{ readonly ok: number }, [string, string, string, number]>(`
                    select 1 as ok
                    from publications
                    where project_id = ?1
                      and id = ?2
                      and remote_removal_state = 'running'
                      and remote_removal_claim_token = ?3
                      and remote_removal_lease_expires_at >= ?4
                `)
                .get(projectId, publicationId, claimToken, now)
            return row !== null
        },

        async startExternalEffect(
            projectId: string,
            publicationId: string,
            claimToken: string,
            now: number
        ): Promise<boolean> {
            const result = await sql
                .statement<never, [number, string, string, string]>(`
                    update publications
                    set remote_removal_effect_started_at = coalesce(remote_removal_effect_started_at, ?1)
                    where project_id = ?2
                      and id = ?3
                      and remote_removal_state = 'running'
                      and remote_removal_claim_token = ?4
                      and remote_removal_lease_expires_at >= ?1
                `)
                .run(now, projectId, publicationId, claimToken)
            return result.changes === 1
        },

        async markThreadMessageRemoved(input: {
            readonly projectId: string
            readonly executionRevisionId: string
            readonly position: number
            readonly removedAt: number
        }): Promise<void> {
            await sql
                .statement<never, [number, string, string, number]>(`
                    update publication_thread_messages
                    set remote_removed_at = coalesce(remote_removed_at, ?1)
                    where project_id = ?2
                      and execution_revision_id = ?3
                      and position = ?4
                `)
                .run(input.removedAt, input.projectId, input.executionRevisionId, input.position)
        },
    }
}

export type PublicationRemoteRemovalStore = ReturnType<typeof createPublicationRemoteRemovalStore>
