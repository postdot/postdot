import {
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    transitionPublication,
    type Publication,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'
import type {
    CancelPostPublicationsInput,
    CancelPublicationsInput,
    RestorePublicationsInput,
} from '../manual-store'
import { createResumableUploadCheckpointReader } from '../resumable-upload-checkpoints'
import { mapSequential } from '../sql/sequential'
import { toActor, toPublication } from './mappers'
import type { ActorRow, PublicationRow } from './rows'

interface ActiveJobRow {
    readonly id: string
    readonly state: 'pending' | 'running'
    readonly runAt: number
    readonly attempts: number
}

interface AuditEventInsert {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface PublicationCancellationStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublication: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationRow | null>
    readonly loadActiveJob: (
        projectId: string,
        publicationId: string
    ) => Promise<ActiveJobRow | null>
    readonly loadProvider: (projectId: string, channelId: string) => Promise<string | null>
    readonly cancelPendingJob: (
        projectId: string,
        jobId: string,
        completedAt: number
    ) => Promise<boolean>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

function requirePublicationIds(input: readonly string[]): string[] {
    const publicationIds = input.map(id => requireNonBlank(id, 'publicationId'))
    if (publicationIds.length === 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'publicationIds must contain at least one publication'
        )
    }
    if (new Set(publicationIds).size !== publicationIds.length) {
        throw new DomainInvariantError(
            'invalid_input',
            'publicationIds must not contain duplicates'
        )
    }
    return publicationIds
}

export function createPublicationCancellationStore(
    database: DatabaseHandle,
    options: PublicationCancellationStoreOptions
) {
    const sql = database.sql
    const uploads = createResumableUploadCheckpointReader(database)
    const cancelPublicationStatement = sql.statement<
        { changes: number },
        [
            stateChangedByActorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(`
        update publications
        set state = 'cancelled',
            error_message = null,
            state_changed_by_actor_id = ?1,
            updated_at = ?2
        where project_id = ?3
          and id = ?4
          and state in ('draft', 'planned', 'scheduled', 'ready', 'failed')
          and updated_at = ?5
    `)

    const loadPostStatement = sql.statement<{ id: string }, [projectId: string, postId: string]>(`
        select id from posts where project_id = ?1 and id = ?2
    `)
    const listScheduledPostPublicationsStatement = sql.statement<
        { id: string },
        [projectId: string, postId: string]
    >(`
        select id
        from publications
        where project_id = ?1
          and post_id = ?2
          and state = 'scheduled'
        order by scheduled_at, id
    `)

    const restorePublicationStatement = sql.statement<
        { changes: number },
        [
            stateChangedByActorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(`
        update publications
        set state = 'draft',
            target_revision_id = null,
            scheduled_at = null,
            scheduled_by_actor_id = null,
            state_changed_by_actor_id = ?1,
            updated_at = ?2
        where project_id = ?3
          and id = ?4
          and state = 'cancelled'
          and updated_at = ?5
    `)
    /** Why a cancelled publication has to stay as it is, one column per reason. */
    const loadRestoreObstaclesStatement = sql.statement<
        { moved: number; trashed: number; detached: number; started: number },
        [projectId: string, publicationId: string]
    >(`
        select
            (select count(*) from publication_moves moves
              where moves.project_id = publications.project_id
                and moves.source_publication_id = publications.id) as moved,
            (select count(*) from posts
              where posts.project_id = publications.project_id
                and posts.id = publications.post_id
                and posts.deleted_at is not null) as trashed,
            (select count(*) from publication_thread_messages messages
              inner join publication_execution_revisions executions
                  on executions.project_id = messages.project_id
                 and executions.id = messages.execution_revision_id
              where executions.project_id = publications.project_id
                and executions.publication_id = publications.id
                and messages.state in ('confirmed', 'sending', 'ambiguous')) as started,
            (select case when exists (
                select 1 from project_channel_attachments attachments
                inner join channels on channels.id = attachments.channel_id
                where attachments.project_id = publications.project_id
                  and attachments.channel_id = publications.channel_id
                  and attachments.state = 'active'
                  and channels.state = 'active'
            ) then 0 else 1 end) as detached
        from publications
        where publications.project_id = ?1
          and publications.id = ?2
    `)

    function refuseRestore(message: string): never {
        throw new DomainInvariantError('invalid_transition', message)
    }

    const restorePublicationsTransaction = defineTransaction(
        database,
        async (input: RestorePublicationsInput): Promise<Publication[] | null> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return null

            const timestamp = requireTimestamp(options.now(), 'now')
            const actor = toActor(actorRow)
            const candidates: { current: Publication; next: Publication }[] = []

            for (const publicationId of input.publicationIds) {
                const row = await options.loadPublication(input.projectId, publicationId)
                const obstacles = await loadRestoreObstaclesStatement.get(
                    input.projectId,
                    publicationId
                )
                if (row === null || obstacles === null) return null

                const current = await toPublication(row)
                const next = transitionPublication({
                    publication: current,
                    to: 'draft',
                    actor,
                    now: timestamp,
                })
                if (Number(obstacles.moved) > 0)
                    refuseRestore(`Publication ${current.id} was moved to another channel`)
                if (Number(obstacles.trashed) > 0)
                    refuseRestore(`Restore the post of publication ${current.id} from the trash`)
                if (Number(obstacles.started) > 0)
                    refuseRestore(`Part of publication ${current.id} is already on the platform`)
                if (Number(obstacles.detached) > 0)
                    refuseRestore(`The channel of publication ${current.id} is no longer active`)

                candidates.push({ current, next })
            }

            // A missing id returns null and commits the transaction. Resolve every id first.
            for (const { current, next } of candidates) {
                const result = await restorePublicationStatement.run(
                    next.stateChangedByActorId,
                    next.updatedAt,
                    input.projectId,
                    next.id,
                    current.updatedAt
                )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not restore publication ${next.id}`
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actor.id,
                    action: 'publication.restored',
                    entityType: 'publication',
                    entityId: next.id,
                    metadataJson: JSON.stringify({
                        fromState: current.state,
                        toState: next.state,
                        previousScheduledAt: current.scheduledAt,
                        deliveryMode: next.deliveryMode,
                    }),
                    createdAt: timestamp,
                })
            }

            return candidates.map(({ next }) => next)
        }
    )

    const cancelPublicationsTransaction = defineTransaction(
        database,
        async (input: CancelPublicationsInput): Promise<Publication[] | null> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return null

            const timestamp = requireTimestamp(options.now(), 'now')
            const actor = toActor(actorRow)
            const currentPublications: PublicationRow[] = []

            for (const publicationId of input.publicationIds) {
                const row = await options.loadPublication(input.projectId, publicationId)
                if (row === null) return null
                currentPublications.push(row)
            }

            const candidates = await mapSequential(currentPublications, async row => {
                const publication = await toPublication(row)
                const activeJob = await options.loadActiveJob(input.projectId, publication.id)
                if (activeJob?.state === 'running') {
                    throw new DomainInvariantError(
                        'invalid_transition',
                        `Cannot cancel publication ${publication.id} while its job is running`
                    )
                }

                // A resumable upload may already be processing on the platform.
                if (
                    publication.state === 'ready' &&
                    activeJob !== null &&
                    (await uploads.hasCheckpoint(input.projectId, activeJob.id))
                )
                    throw new DomainInvariantError(
                        'invalid_transition',
                        'Cannot cancel a publication while its upload is in progress'
                    )

                return {
                    activeJob,
                    current: publication,
                    next: transitionPublication({
                        publication,
                        to: 'cancelled',
                        actor,
                        now: timestamp,
                    }),
                }
            })

            for (const candidate of candidates) {
                const { current, next } = candidate
                const result = await cancelPublicationStatement.run(
                    next.stateChangedByActorId,
                    next.updatedAt,
                    input.projectId,
                    next.id,
                    current.updatedAt
                )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not cancel publication ${next.id}`
                    )
                }

                if (current.state === 'draft' || current.state === 'planned') {
                    await sql
                        .statement(`update publication_approval_requests
                            set state = 'superseded', decided_by_actor_id = ?1,
                                decided_at = ?2, updated_at = ?2
                            where project_id = ?3 and publication_id = ?4 and state = 'pending'`)
                        .run(actor.id, timestamp, input.projectId, next.id)
                }

                const provider =
                    next.deliveryMode === 'manual'
                        ? 'manual'
                        : await options.loadProvider(input.projectId, next.channelId)
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actor.id,
                    action: 'publication.cancelled',
                    entityType: 'publication',
                    entityId: next.id,
                    metadataJson: JSON.stringify({
                        fromState: current.state,
                        toState: next.state,
                        scheduledAt: current.scheduledAt,
                        deliveryMode: next.deliveryMode,
                        provider,
                    }),
                    createdAt: timestamp,
                })

                if (candidate.activeJob !== null) {
                    if (
                        !(await options.cancelPendingJob(
                            input.projectId,
                            candidate.activeJob.id,
                            timestamp
                        ))
                    ) {
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not cancel job ${candidate.activeJob.id}`
                        )
                    }

                    await options.insertAuditEvent({
                        id: options.createId(),
                        projectId: input.projectId,
                        actorId: actor.id,
                        action: 'publication.execution.cancelled',
                        entityType: 'publication',
                        entityId: next.id,
                        metadataJson: JSON.stringify({
                            jobId: candidate.activeJob.id,
                            attempt: candidate.activeJob.attempts,
                            occurredAt: timestamp,
                            cancelledAt: timestamp,
                            runAt: candidate.activeJob.runAt,
                            fromState: current.state,
                            toState: next.state,
                            deliveryMode: next.deliveryMode,
                            provider,
                            lifecycleEvent: 'publication.cancelled',
                        }),
                        createdAt: timestamp,
                    })
                }
            }

            return candidates.map(candidate => candidate.next)
        }
    )

    const cancelPostPublicationsTransaction = defineTransaction(
        database,
        async (input: CancelPostPublicationsInput): Promise<Publication[] | null> => {
            if ((await options.loadActor(input.projectId, input.subjectId)) === null) return null
            if ((await loadPostStatement.get(input.projectId, input.postId)) === null) return null

            const publicationIds = (
                await listScheduledPostPublicationsStatement.all(input.projectId, input.postId)
            ).map(row => row.id)
            // The confirmation named these destinations; a different set means the post changed.
            if (input.expectedPublicationIds !== undefined) {
                const expected = new Set(input.expectedPublicationIds)
                if (
                    expected.size !== publicationIds.length ||
                    publicationIds.some(id => !expected.has(id))
                ) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        'The scheduled channels of this post changed; review it again'
                    )
                }
            }
            if (publicationIds.length === 0) return []

            return cancelPublicationsTransaction({
                projectId: input.projectId,
                publicationIds,
                subjectId: input.subjectId,
            })
        }
    )

    return {
        /** Cancels every scheduled destination of one post in a single transaction. */
        async cancelPostPublications(
            input: CancelPostPublicationsInput
        ): Promise<Publication[] | null> {
            return cancelPostPublicationsTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                postId: requireNonBlank(input.postId, 'postId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                ...(input.expectedPublicationIds === undefined
                    ? {}
                    : {
                          expectedPublicationIds: input.expectedPublicationIds.map(id =>
                              requireNonBlank(id, 'publicationId')
                          ),
                      }),
            })
        },

        async cancelPublications(input: CancelPublicationsInput): Promise<Publication[] | null> {
            const publicationIds = requirePublicationIds(input.publicationIds)

            return cancelPublicationsTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationIds,
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },

        /** Puts cancelled publications back in drafts, without their former time. */
        async restorePublications(input: RestorePublicationsInput): Promise<Publication[] | null> {
            return restorePublicationsTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationIds: requirePublicationIds(input.publicationIds),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}
