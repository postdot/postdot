import {
    DomainInvariantError,
    isLatePost,
    latePostErrorMessage,
    requireNonBlank,
    requireTimestamp,
    reschedulePublication,
    type Publication,
} from '@postdot/core'

import { createChannelCadenceStore } from '../channel-cadence'
import { defineTransaction, type DatabaseHandle } from '../client'
import type { ReschedulePublicationsInput } from '../manual-store'
import { mapSequential } from '../sql/sequential'
import { toActor, toPublication } from './mappers'
import type { ActorRow, PublicationRow } from './rows'

interface ActiveJobRow {
    readonly id: string
    readonly state: 'pending' | 'running'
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

export interface PublicationSchedulingStoreOptions {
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
    readonly updatePendingJob: (
        projectId: string,
        jobId: string,
        runAt: number,
        updatedAt: number
    ) => Promise<boolean>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

export function createPublicationSchedulingStore(
    database: DatabaseHandle,
    options: PublicationSchedulingStoreOptions
) {
    const cadence = createChannelCadenceStore(database)
    const sql = database.sql
    // Scheduled and planned work both carry a time that may move, and a planned
    // publication stays planned. The only failed one that comes this far missed its
    // time (SPEC-033): it is scheduled again, with the work it already had.
    const reschedulePublicationStatement = sql.statement<
        { changes: number },
        [
            scheduledAt: number,
            scheduledByActorId: string,
            stateChangedByActorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(`
        update publications
        set scheduled_at = ?1,
            state = case when state = 'failed' then 'scheduled' else state end,
            error_message = null,
            scheduled_by_actor_id = ?2,
            state_changed_by_actor_id = ?3,
            updated_at = ?4
        where project_id = ?5
          and id = ?6
          and state in ('scheduled', 'planned', 'failed')
          and updated_at = ?7
    `)
    // "This occurrence only": pin the successor's cadence to the time before
    // the move (migration 0069). Only a recurring publication carries one.
    const anchorRecurrenceStatement = sql.statement<
        { changes: number },
        [
            scheduledAt: number,
            scheduledByActorId: string,
            stateChangedByActorId: string,
            updatedAt: number,
            anchorAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(`
        update publications
        set scheduled_at = ?1,
            state = case when state = 'failed' then 'scheduled' else state end,
            error_message = null,
            scheduled_by_actor_id = ?2,
            state_changed_by_actor_id = ?3,
            updated_at = ?4,
            recurrence_anchor_at = case when recurrence_active = 1 then coalesce(recurrence_anchor_at, ?5) else recurrence_anchor_at end
        where project_id = ?6
          and id = ?7
          and state in ('scheduled', 'planned', 'failed')
          and updated_at = ?8
    `)
    // "This and following occurrences": the chain follows the new time.
    const clearRecurrenceAnchorStatement = sql.statement<
        { changes: number },
        [
            scheduledAt: number,
            scheduledByActorId: string,
            stateChangedByActorId: string,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(`
        update publications
        set scheduled_at = ?1,
            state = case when state = 'failed' then 'scheduled' else state end,
            error_message = null,
            scheduled_by_actor_id = ?2,
            state_changed_by_actor_id = ?3,
            updated_at = ?4,
            recurrence_anchor_at = null
        where project_id = ?5
          and id = ?6
          and state in ('scheduled', 'planned', 'failed')
          and updated_at = ?7
    `)

    const resumeLateJobStatement = sql.statement<
        { changes: number },
        [
            runAt: number,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            errorMessage: string,
        ]
    >(`
        update jobs
        set state = 'pending',
            run_at = ?1,
            claimed_by_actor_id = null,
            claimed_at = null,
            effect_started_at = null,
            started_at = null,
            completed_at = null,
            error_message = null,
            updated_at = ?2
        where id = (
            select id from jobs
            where project_id = ?3
              and publication_id = ?4
              and state = 'failed'
              and error_message = ?5
            order by completed_at desc, id desc
            limit 1
        )
    `)

    const reschedulePublicationsTransaction = defineTransaction(
        database,
        async (input: ReschedulePublicationsInput): Promise<Publication[] | null> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return null

            const timestamp = requireTimestamp(options.now(), 'now')
            const actor = toActor(actorRow)
            const currentPublications: PublicationRow[] = []

            for (const publicationId of input.publicationIds) {
                const row = await options.loadPublication(input.projectId, publicationId)
                if (row === null) return null
                if (
                    input.expectedPublicationUpdatedAt !== undefined &&
                    row.updatedAt !== input.expectedPublicationUpdatedAt
                )
                    throw new DomainInvariantError('write_conflict', 'Publication settings changed')
                currentPublications.push(row)
            }

            const candidates = await mapSequential(currentPublications, async row => {
                const publication = toPublication(row)
                const activeJob = await options.loadActiveJob(input.projectId, publication.id)
                if (activeJob?.state === 'running') {
                    throw new DomainInvariantError(
                        'invalid_transition',
                        `Cannot reschedule publication ${publication.id} while its job is running`
                    )
                }

                return {
                    activeJob,
                    current: publication,
                    next: reschedulePublication(
                        publication,
                        input.scheduledTimes?.[publication.id] ?? input.scheduledAt,
                        actor,
                        timestamp
                    ),
                }
            })

            // Planned work publishes nothing and counts against no limit until
            // it is confirmed, so it is not a cadence candidate either.
            await cadence.check({
                projectId: input.projectId,
                actorId: actor.id,
                now: timestamp,
                confirmation: input.cadenceConfirmation,
                candidates: candidates
                    .filter(c => c.current.state !== 'planned')
                    .map(c => ({
                        id: c.current.id,
                        channelId: c.current.channelId,
                        at: c.next.scheduledAt,
                    })),
            })
            for (const candidate of candidates) {
                const { current, next } = candidate
                const result =
                    input.recurrenceScope === 'occurrence'
                        ? await anchorRecurrenceStatement.run(
                              next.scheduledAt as number,
                              next.scheduledByActorId as string,
                              next.stateChangedByActorId,
                              next.updatedAt,
                              current.scheduledAt as number,
                              input.projectId,
                              next.id,
                              current.updatedAt
                          )
                        : input.recurrenceScope === 'following'
                          ? await clearRecurrenceAnchorStatement.run(
                                next.scheduledAt as number,
                                next.scheduledByActorId as string,
                                next.stateChangedByActorId,
                                next.updatedAt,
                                input.projectId,
                                next.id,
                                current.updatedAt
                            )
                          : await reschedulePublicationStatement.run(
                                next.scheduledAt as number,
                                next.scheduledByActorId as string,
                                next.stateChangedByActorId,
                                next.updatedAt,
                                input.projectId,
                                next.id,
                                current.updatedAt
                            )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not reschedule publication ${next.id}`
                    )
                }

                if (isLatePost(current)) {
                    const resumed = await resumeLateJobStatement.run(
                        next.scheduledAt as number,
                        timestamp,
                        input.projectId,
                        next.id,
                        latePostErrorMessage
                    )
                    if (resumed.changes !== 1)
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not schedule late publication ${next.id} again`
                        )
                }
                if (candidate.activeJob !== null) {
                    if (
                        !(await options.updatePendingJob(
                            input.projectId,
                            candidate.activeJob.id,
                            next.scheduledAt as number,
                            timestamp
                        ))
                    ) {
                        throw new DomainInvariantError(
                            'claim_mismatch',
                            `Could not reschedule job ${candidate.activeJob.id}`
                        )
                    }
                }

                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId: input.projectId,
                    actorId: actor.id,
                    action: 'publication.rescheduled',
                    entityType: 'publication',
                    entityId: next.id,
                    metadataJson: JSON.stringify({
                        fromScheduledAt: current.scheduledAt,
                        scheduledAt: next.scheduledAt,
                        deliveryMode: next.deliveryMode,
                        changedFields: ['schedule'],
                        ...(input.recurrenceScope === undefined
                            ? {}
                            : { recurrenceScope: input.recurrenceScope }),
                    }),
                    createdAt: timestamp,
                })
            }

            return candidates.map(candidate => candidate.next)
        }
    )

    return {
        async reschedulePublications(
            input: ReschedulePublicationsInput
        ): Promise<Publication[] | null> {
            const publicationIds = input.publicationIds.map(id =>
                requireNonBlank(id, 'publicationId')
            )
            if (new Set(publicationIds).size !== publicationIds.length) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'publicationIds must not contain duplicates'
                )
            }

            if (input.scheduledTimes !== undefined) {
                const keys = Object.keys(input.scheduledTimes)
                if (
                    keys.length !== publicationIds.length ||
                    keys.some(id => !publicationIds.includes(id))
                ) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'scheduledTimes must include every selected publication exactly once'
                    )
                }
                for (const at of Object.values(input.scheduledTimes))
                    requireTimestamp(at, 'scheduledAt')
            }

            return reschedulePublicationsTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationIds,
                scheduledAt: requireTimestamp(input.scheduledAt, 'scheduledAt'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}
