import {
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    type Publication,
} from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { toActor, toPublication } from './manual-store/mappers'
import type { ActorRow, PublicationRow } from './manual-store/rows'
import { publicationColumns } from './manual-store/sql-fragments'

export const recurrenceMinIntervalDays = 7
export const recurrenceMaxIntervalDays = 365
const recurrenceDayMs = 86_400_000

export interface SetPublicationRecurrenceInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly enabled: boolean
    readonly intervalDays?: number
    readonly maxRuns?: number | null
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

export interface PublicationRecurrenceStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublication: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationRow | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

interface SourcePublicationRow {
    readonly id: string
    readonly postId: string
    readonly channelId: string
    readonly targetRevisionId: string | null
    readonly deliveryMode: Publication['deliveryMode']
    readonly reviewState: Publication['reviewState']
    readonly confirmedDestinationRevision: number
    readonly scheduledByActorId: string | null
    readonly createdByActorId: string
    readonly publishedByActorId: string | null
    readonly lastAssessedProfileVersionId: string | null
    readonly profileAssessmentIssuesJson: string
    readonly recurrenceIntervalDays: number | null
    readonly recurrenceMaxRuns: number | null
    readonly recurrenceRunCount: number
    readonly recurrenceActive: number
    readonly recurrenceAnchorAt: number | null
}

interface TargetRevisionRow {
    readonly id: string
    readonly sequence: number
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly deliveryMode: Publication['deliveryMode']
    readonly mediaReferenceCount: number
    readonly contentJson: string
    readonly contentHash: string
    readonly profileHash: string
    readonly schemaHash: string
    readonly validationIssuesJson: string
    readonly createdByActorId: string
    readonly utmParamsJson: string | null
}

interface RevisionMediaRow {
    readonly assetId: string
    readonly representationId: string
    readonly position: number
    readonly contentPath: string
    readonly role: string | null
    readonly accessibilityText: string | null
    readonly threadPosition: number | null
}

interface WorkingDraftRow {
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly baseSourceContent: string
    readonly contentJson: string
    readonly reviewState: Publication['reviewState']
    readonly validationIssuesJson: string
    readonly lastAssessedProfileVersionId: string | null
    readonly revision: number
    readonly updatedByActorId: string
}

export interface SpawnNextRecurrenceInput {
    readonly projectId: string
    readonly publicationId: string
    readonly publishedAt: number
    readonly createId: () => string
    readonly insertAuditEvent?: (input: AuditEventInsert) => Promise<unknown>
}

/**
 * Spawns the next occurrence of a published recurring publication.
 *
 * Must run inside the transaction that published the source occurrence. The
 * source row is deactivated with a compare-and-set first, so a retried or
 * racing completion finds `recurrence_active = 0` and spawns nothing. The new
 * occurrence copies the source target revision, its media, tags and working
 * draft, and receives a pending job when its delivery is automatic.
 */
export async function spawnNextRecurrence(
    database: DatabaseHandle,
    input: SpawnNextRecurrenceInput
): Promise<string | null> {
    const sql = database.sql
    const source = await sql
        .statement<SourcePublicationRow, [string, string]>(
            `select id,
                    post_id as postId,
                    channel_id as channelId,
                    target_revision_id as targetRevisionId,
                    delivery_mode as deliveryMode,
                    review_state as reviewState,
                    confirmed_destination_revision as confirmedDestinationRevision,
                    scheduled_by_actor_id as scheduledByActorId,
                    created_by_actor_id as createdByActorId,
                    published_by_actor_id as publishedByActorId,
                    last_assessed_profile_version_id as lastAssessedProfileVersionId,
                    profile_assessment_issues_json as profileAssessmentIssuesJson,
                    recurrence_interval_days as recurrenceIntervalDays,
                    recurrence_max_runs as recurrenceMaxRuns,
                    recurrence_run_count as recurrenceRunCount,
                    recurrence_active as recurrenceActive,
                    recurrence_anchor_at as recurrenceAnchorAt
             from publications
             where project_id = ?1 and id = ?2 and state = 'published'`
        )
        .get(input.projectId, input.publicationId)
    if (source === null || source.recurrenceIntervalDays === null || !source.recurrenceActive)
        return null

    const targetRevision =
        source.targetRevisionId === null
            ? null
            : await sql
                  .statement<TargetRevisionRow, [string, string, string]>(
                      `select id, sequence, profile_version_id as profileVersionId,
                              source_revision as sourceRevision, delivery_mode as deliveryMode,
                              media_reference_count as mediaReferenceCount,
                              content_json as contentJson, content_hash as contentHash,
                              profile_hash as profileHash, schema_hash as schemaHash,
                              validation_issues_json as validationIssuesJson,
                              created_by_actor_id as createdByActorId,
                              utm_params_json as utmParamsJson
                       from publication_target_revisions
                       where project_id = ?1 and id = ?2 and publication_id = ?3`
                  )
                  .get(input.projectId, source.targetRevisionId, source.id)

    // Claim the spawn: exactly one completion wins the deactivation.
    const claimed = await sql
        .statement<{ changes: number }, [number, string, string]>(
            `update publications
             set recurrence_active = 0, updated_at = ?1
             where project_id = ?2 and id = ?3 and state = 'published' and recurrence_active = 1`
        )
        .run(input.publishedAt, input.projectId, source.id)
    if (claimed.changes !== 1) return null

    const runCount = source.recurrenceRunCount + 1
    if (source.recurrenceMaxRuns !== null && runCount >= source.recurrenceMaxRuns) return null
    if (targetRevision === null) return null

    const scheduledByActorId =
        source.publishedByActorId ?? source.scheduledByActorId ?? source.createdByActorId
    // A move that chose "this occurrence only" anchored the chain at the time
    // before the move (migration 0069); the successor keeps that cadence.
    const anchorAt = source.recurrenceAnchorAt ?? input.publishedAt
    const scheduledAt = anchorAt + source.recurrenceIntervalDays * recurrenceDayMs
    const nextPublicationId = input.createId()
    const nextTargetRevisionId = input.createId()

    await sql
        .statement(
            `insert into publications (
                id, project_id, post_id, channel_id, confirmed_destination_revision,
                target_revision_id, delivery_mode, review_state, state, scheduled_at,
                created_by_actor_id, scheduled_by_actor_id, state_changed_by_actor_id,
                last_assessed_profile_version_id, profile_assessment_issues_json,
                recurrence_interval_days, recurrence_max_runs, recurrence_run_count,
                recurrence_active, created_at, updated_at
             ) values (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
            nextPublicationId,
            input.projectId,
            source.postId,
            source.channelId,
            source.confirmedDestinationRevision,
            nextTargetRevisionId,
            source.deliveryMode,
            source.reviewState,
            scheduledAt,
            source.createdByActorId,
            scheduledByActorId,
            scheduledByActorId,
            source.lastAssessedProfileVersionId,
            source.profileAssessmentIssuesJson,
            source.recurrenceIntervalDays,
            source.recurrenceMaxRuns,
            runCount,
            input.publishedAt,
            input.publishedAt
        )

    // The next occurrence carries the source revision's frozen tracking
    // params verbatim: recurrence is the same approved payload series, and
    // a rename or toggle since the source published must not rewrite it.
    await sql
        .statement(
            `insert into publication_target_revisions (
                id, project_id, publication_id, sequence, profile_version_id, source_revision,
                delivery_mode, media_reference_count, content_json, content_hash, profile_hash,
                schema_hash, validation_issues_json, created_by_actor_id, created_at,
                utm_params_json
             ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            nextTargetRevisionId,
            input.projectId,
            nextPublicationId,
            targetRevision.sequence,
            targetRevision.profileVersionId,
            targetRevision.sourceRevision,
            targetRevision.deliveryMode,
            targetRevision.mediaReferenceCount,
            targetRevision.contentJson,
            targetRevision.contentHash,
            targetRevision.profileHash,
            targetRevision.schemaHash,
            targetRevision.validationIssuesJson,
            targetRevision.createdByActorId,
            input.publishedAt,
            targetRevision.utmParamsJson
        )

    const media = await sql
        .statement<RevisionMediaRow, [string, string]>(
            `select asset_id as assetId, representation_id as representationId,
                    position, content_path as contentPath, role, accessibility_text as accessibilityText,
                    thread_position as threadPosition
             from publication_revision_media
             where project_id = ?1 and target_revision_id = ?2
             order by position`
        )
        .all(input.projectId, targetRevision.id)
    for (const item of media) {
        await sql
            .statement(
                `insert into publication_revision_media (
                    id, project_id, target_revision_id, asset_id, representation_id, position,
                    content_path, role, accessibility_text, thread_position, created_at
                 ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                input.createId(),
                input.projectId,
                nextTargetRevisionId,
                item.assetId,
                item.representationId,
                item.position,
                item.contentPath,
                item.role,
                item.accessibilityText,
                item.threadPosition,
                input.publishedAt
            )
    }

    const draft = await sql
        .statement<WorkingDraftRow, [string, string]>(
            `select profile_version_id as profileVersionId, source_revision as sourceRevision,
                    base_source_content as baseSourceContent, content_json as contentJson,
                    review_state as reviewState, validation_issues_json as validationIssuesJson,
                    last_assessed_profile_version_id as lastAssessedProfileVersionId,
                    revision, updated_by_actor_id as updatedByActorId
             from publication_working_drafts
             where project_id = ?1 and publication_id = ?2`
        )
        .get(input.projectId, source.id)
    if (draft !== null) {
        await sql
            .statement(
                `insert into publication_working_drafts (
                    id, project_id, publication_id, profile_version_id, source_revision,
                    base_source_content, content_json, review_state, validation_issues_json,
                    last_assessed_profile_version_id, revision, updated_by_actor_id,
                    created_at, updated_at
                 ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                input.createId(),
                input.projectId,
                nextPublicationId,
                draft.profileVersionId,
                draft.sourceRevision,
                draft.baseSourceContent,
                draft.contentJson,
                draft.reviewState,
                draft.validationIssuesJson,
                draft.lastAssessedProfileVersionId,
                draft.revision,
                draft.updatedByActorId,
                input.publishedAt,
                input.publishedAt
            )
    }

    const tags = await sql
        .statement<{ readonly tagId: string }, [string, string]>(
            'select tag_id as tagId from publication_tags where project_id = ?1 and publication_id = ?2'
        )
        .all(input.projectId, source.id)
    for (const tag of tags) {
        await sql
            .statement(
                'insert into publication_tags (project_id, publication_id, tag_id, created_at) values (?, ?, ?, ?)'
            )
            .run(input.projectId, nextPublicationId, tag.tagId, input.publishedAt)
    }

    if (source.deliveryMode === 'automatic') {
        await sql
            .statement(
                `insert into jobs (
                    id, project_id, publication_id, state, run_at, created_at, updated_at
                 ) values (?, ?, ?, 'pending', ?, ?, ?)`
            )
            .run(
                input.createId(),
                input.projectId,
                nextPublicationId,
                scheduledAt,
                input.publishedAt,
                input.publishedAt
            )
    }

    if (input.insertAuditEvent !== undefined) {
        recordDatabaseCommitProject(database, input.projectId)
        await input.insertAuditEvent({
            id: input.createId(),
            projectId: input.projectId,
            actorId: scheduledByActorId,
            action: 'publication.recurrence_spawned',
            entityType: 'publication',
            entityId: nextPublicationId,
            metadataJson: JSON.stringify({
                sourcePublicationId: source.id,
                scheduledAt,
                intervalDays: source.recurrenceIntervalDays,
                maxRuns: source.recurrenceMaxRuns,
                runCount,
            }),
            createdAt: input.publishedAt,
        })
    }
    return nextPublicationId
}

export function createPublicationRecurrenceStore(
    database: DatabaseHandle,
    options: PublicationRecurrenceStoreOptions
) {
    const sql = database.sql
    const setRecurrenceStatement = sql.statement<
        { changes: number },
        [
            intervalDays: number | null,
            maxRuns: number | null,
            runCount: number,
            active: number,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(
        `update publications
         set recurrence_interval_days = ?1,
             recurrence_max_runs = ?2,
             recurrence_run_count = ?3,
             recurrence_active = ?4,
             updated_at = ?5
         where project_id = ?6
           and id = ?7
           and updated_at = ?8`
    )
    const loadPublicationStatement = sql.statement<PublicationRow, [string, string]>(
        `select ${publicationColumns} from publications where project_id = ?1 and id = ?2`
    )

    const setPublicationRecurrenceTransaction = defineTransaction(
        database,
        async (input: SetPublicationRecurrenceInput): Promise<Publication | null> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return null
            const row = await options.loadPublication(input.projectId, input.publicationId)
            if (row === null) return null

            let intervalDays: number | null = null
            let maxRuns: number | null = null
            const preservedRunCount = row.recurrenceRunCount ?? 0
            if (input.enabled) {
                if (
                    input.intervalDays === undefined ||
                    !Number.isSafeInteger(input.intervalDays) ||
                    input.intervalDays < recurrenceMinIntervalDays ||
                    input.intervalDays > recurrenceMaxIntervalDays
                )
                    throw new DomainInvariantError(
                        'invalid_input',
                        `intervalDays must be an integer between ${recurrenceMinIntervalDays} and ${recurrenceMaxIntervalDays}`
                    )
                if (
                    input.maxRuns !== undefined &&
                    input.maxRuns !== null &&
                    (!Number.isSafeInteger(input.maxRuns) || input.maxRuns < 1)
                )
                    throw new DomainInvariantError(
                        'invalid_input',
                        'maxRuns must be a positive integer or null'
                    )
                if (
                    input.maxRuns !== undefined &&
                    input.maxRuns !== null &&
                    input.maxRuns <= preservedRunCount
                )
                    throw new DomainInvariantError(
                        'invalid_input',
                        'maxRuns must exceed the runs already completed in this chain'
                    )
                if (['published', 'publishing', 'cancelled'].includes(row.state))
                    throw new DomainInvariantError(
                        'invalid_transition',
                        'Recurrence can only be enabled before this publication is published'
                    )
                intervalDays = input.intervalDays
                maxRuns = input.maxRuns ?? null
            }

            const actor = toActor(actorRow)
            const timestamp = requireTimestamp(options.now(), 'now')
            const result = await setRecurrenceStatement.run(
                intervalDays,
                maxRuns,
                preservedRunCount,
                input.enabled ? 1 : 0,
                timestamp,
                input.projectId,
                input.publicationId,
                row.updatedAt
            )
            if (result.changes !== 1)
                throw new DomainInvariantError(
                    'claim_mismatch',
                    'Publication settings changed; reload and try again'
                )

            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'publication.recurrence_set',
                entityType: 'publication',
                entityId: input.publicationId,
                metadataJson: JSON.stringify({
                    enabled: input.enabled,
                    intervalDays,
                    maxRuns,
                }),
                createdAt: timestamp,
            })

            const updated = await loadPublicationStatement.get(input.projectId, input.publicationId)
            return updated === null ? null : toPublication(updated)
        }
    )

    return {
        async setPublicationRecurrence(
            input: SetPublicationRecurrenceInput
        ): Promise<Publication | null> {
            return setPublicationRecurrenceTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationId: requireNonBlank(input.publicationId, 'publicationId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}
